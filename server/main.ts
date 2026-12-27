import { resolve } from 'node:path'
import { buildApp } from './app.ts'

const HOST = '127.0.0.1'
const DAY_MS = 24 * 3600_000
/** Assez court pour qu'un PC mis en veille rattrape la sauvegarde du jour. */
const CHECK_MS = 3600_000
const TRASH_MS = 30 * DAY_MS

const port = Number(process.env.ALINEA_PORT ?? 4310)
const dataDir = resolve(process.env.ALINEA_DATA ?? 'data')

const backupDir = process.env.ALINEA_BACKUP ? resolve(process.env.ALINEA_BACKUP) : undefined

const app = await buildApp({ dataDir, backupDir, webDir: resolve(import.meta.dirname, '../dist'), logStream: process.stdout })
const { pages, index, backups } = app.services

function maintain(): void {
  const purged = pages.purge(Date.now() - TRASH_MS)
  if (purged) app.log.info(`${purged} page(s) retirée(s) de la corbeille après 30 jours`)
  // L'échec reste visible dans les réglages; il ne doit pas arrêter le wiki.
  backups.runIfDue().catch((error: unknown) => app.log.error(error, 'Sauvegarde impossible'))
}

maintain()
setInterval(maintain, CHECK_MS).unref()
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)))
}

await app.listen({ host: HOST, port })
index.vocabulary.load()
