import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const MAX_FILE_BYTES = 50 * 1024 * 1024

export class UnsupportedFileError extends Error {}

// Le type vient du contenu, jamais du nom ni de ce qu'annonce le client.
const TYPES = [
  { extension: 'png', mime: 'image/png', matches: (d: Buffer) => d.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')) },
  { extension: 'jpg', mime: 'image/jpeg', matches: (d: Buffer) => d.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  { extension: 'webp', mime: 'image/webp', matches: (d: Buffer) => d.toString('latin1', 0, 4) === 'RIFF' && d.toString('latin1', 8, 12) === 'WEBP' },
] as const

const NAME = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpg|webp)$/

export class FileStore {
  readonly folder: string

  constructor(dataDir: string) {
    this.folder = join(dataDir, 'files')
    mkdirSync(this.folder, { recursive: true })
  }

  async save(data: Buffer): Promise<{ id: string; url: string }> {
    const type = TYPES.find((candidate) => candidate.matches(data))
    if (!type) throw new UnsupportedFileError('Formats acceptés : JPEG, PNG et WebP')
    const id = `${randomUUID()}.${type.extension}`
    const path = join(this.folder, id)
    // Renommé une fois complet : un arrêt brutal ne laisse jamais une image tronquée sous son vrai nom.
    await writeFile(`${path}.partiel`, data)
    await rename(`${path}.partiel`, path)
    return { id, url: `/api/files/${id}` }
  }

  async remove(id: string): Promise<void> {
    if (NAME.test(id)) await rm(join(this.folder, id), { force: true })
  }

  async read(id: string): Promise<{ data: Buffer; mime: string } | null> {
    const extension = NAME.exec(id)?.[1]
    const type = TYPES.find((candidate) => candidate.extension === extension)
    if (!type) return null
    try {
      return { data: await readFile(join(this.folder, id)), mime: type.mime }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
}
