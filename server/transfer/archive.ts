import { createWriteStream, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'

export class ImportError extends Error {}

export type Limits = { maxBytes: number; maxEntries: number }
export type ArchiveFile = { path: string; size: number; read: () => Promise<Buffer>; saveTo: (path: string) => Promise<void> }

const DAMAGED = 'Fichier ZIP illisible ou dangereux. Rien n’a été importé.'

function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    // yauzl refuse lui-même les chemins absolus ou contenant « .. », et vérifie les tailles annoncées.
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (error, zip) => error ? reject(new ImportError(DAMAGED)) : resolve(zip!))
  })
}

function list(zip: yauzl.ZipFile): Promise<ArchiveFile[]> {
  return new Promise((resolve, reject) => {
    const found: ArchiveFile[] = []
    zip.on('error', () => reject(new ImportError(DAMAGED)))
    zip.on('end', () => resolve(found))
    zip.on('entry', (entry: yauzl.Entry) => {
      const open = () => new Promise<Readable>((done, fail) => {
        zip.openReadStream(entry, (error, stream) => error ? fail(new ImportError(DAMAGED)) : done(stream!))
      })
      // Apple décompose les accents : deux écritures du même nom doivent se rejoindre.
      const path = entry.fileName.normalize('NFC')
      const isNoise = path.endsWith('/') || path.startsWith('__MACOSX/') || path.endsWith('.DS_Store')
      if (!isNoise) {
        found.push({
          path, size: entry.uncompressedSize,
          read: async () => buffer(await open()),
          saveTo: async (target) => pipeline(await open(), createWriteStream(target)),
        })
      }
      zip.readEntry()
    })
    zip.readEntry()
  })
}

/** Contenu d'un ZIP, y compris celui des ZIP qu'il contient (Notion découpe ainsi ses gros exports). */
export async function withArchive<T>(path: string, limits: Limits, work: (files: ArchiveFile[]) => Promise<T>): Promise<T> {
  const temp = mkdtempSync(join(tmpdir(), 'facteur-import-'))
  const opened: yauzl.ZipFile[] = []
  const files: ArchiveFile[] = []
  let bytes = 0
  let entries = 0

  const read = async (zipPath: string, nested: boolean): Promise<void> => {
    const zip = await openZip(zipPath)
    opened.push(zip)
    if (entries + zip.entryCount > limits.maxEntries) throw new ImportError('Ce fichier contient trop d’éléments. Rien n’a été importé.')
    entries += zip.entryCount
    for (const file of await list(zip)) {
      bytes += file.size
      if (bytes > limits.maxBytes) throw new ImportError('Ce fichier est trop volumineux une fois décompressé. Rien n’a été importé.')
      if (!nested && /\.zip$/i.test(file.path)) {
        const target = join(temp, `${opened.length}.zip`)
        await file.saveTo(target)
        await read(target, true)
      } else files.push(file)
    }
  }

  try {
    await read(path, false)
    return await work(files)
  } finally {
    for (const zip of opened) zip.close()
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
