import { existsSync, readdirSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BackupStatus } from '../shared/types.ts'
import { checkDatabase } from './db.ts'
import type { Db } from './db.ts'

const COPY_NAME = /^facteur-(\d{4}-\d{2}-\d{2})\.db$/
const PARTIAL = '.partiel'

type Options = { db: Db; dataDir: string; target: string; keep: number; now: () => number }

function localDay(time: number): string {
  const d = new Date(time)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** Copie les fichiers absents ou incomplets. Une image ne change jamais : inutile de recopier les autres. */
async function copyMissing(source: string, target: string): Promise<void> {
  await mkdir(target, { recursive: true })
  if (!existsSync(source)) return
  for (const name of await readdir(source)) {
    if (name.endsWith(PARTIAL)) continue
    const [from, to] = [join(source, name), join(target, name)]
    const { size } = await stat(from)
    const existing = await stat(to).catch(() => null)
    if (existing?.size !== size) await copyFile(from, to)
  }
}

/** Une copie de la base par jour, et un dossier d'images commun à toutes les copies. */
export class Backups {
  #options: Options
  #error: string | null = null
  #running: Promise<string> | null = null

  constructor(options: Options) {
    this.#options = options
  }

  status(): BackupStatus {
    const days = this.#days()
    return { folder: this.#options.target, last: days.at(-1) ?? null, count: days.length, error: this.#error }
  }

  async runIfDue(): Promise<boolean> {
    if (this.#days().includes(localDay(this.#options.now()))) return false
    await this.run()
    return true
  }

  /** Crée ou remplace la copie du jour. Deux demandes simultanées partagent la même copie. */
  run(): Promise<string> {
    this.#running ??= this.#copy()
      .then((file) => { this.#error = null; return file })
      .catch((error: unknown) => { this.#error = error instanceof Error ? error.message : String(error); throw error })
      .finally(() => { this.#running = null })
    return this.#running
  }

  async #copy(): Promise<string> {
    const { db, dataDir, target, keep, now } = this.#options
    await mkdir(target, { recursive: true })
    const file = join(target, `facteur-${localDay(now())}.db`)
    const partial = file + PARTIAL
    await rm(partial, { force: true })
    // La base d'abord : toutes les images qu'elle cite existent déjà sur le disque.
    await db.backupTo(partial)
    checkDatabase(partial)
    await copyMissing(join(dataDir, 'files'), join(target, 'files'))
    await rename(partial, file)
    for (const day of this.#days().slice(0, -keep)) await rm(join(target, `facteur-${day}.db`))
    return file
  }

  #days(): string[] {
    try {
      return readdirSync(this.#options.target).flatMap((name) => COPY_NAME.exec(name)?.[1] ?? []).sort()
    } catch {
      return []
    }
  }
}

/**
 * Remplace les données par une copie. Le serveur doit être arrêté.
 * Renvoie le dossier où les données remplacées sont conservées, ou null s'il n'y en avait pas.
 */
export async function restoreBackup(file: string, dataDir: string): Promise<string | null> {
  checkDatabase(file)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const incoming = `${dataDir}-restauration-${stamp}`
  await mkdir(incoming, { recursive: true })
  await copyFile(file, join(incoming, 'facteur.db'))
  await copyMissing(join(dirname(file), 'files'), join(incoming, 'files'))

  const previous = existsSync(dataDir) ? `${dataDir}-avant-${stamp}` : null
  if (previous) await rename(dataDir, previous)
  await rename(incoming, dataDir)
  return previous
}
