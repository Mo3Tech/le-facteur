import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import yazl from 'yazl'
import type { PageMeta } from '../../shared/types.ts'
import type { FileStore } from '../files.ts'
import type { PageStore } from '../pages.ts'
import { toMarkdown } from './markdown.ts'

// Windows limite un chemin à 260 caractères par défaut.
const MAX_NAME = 60
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i
const IMAGE = /^\/api\/files\/([^/]+)$/

function safeName(title: string): string {
  const name = [...title.replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, MAX_NAME).join('').replace(/^\.+|[. ]+$/g, '')
  return RESERVED.test(name) ? `${name}_` : name || 'Sans titre'
}

/** Chemin de chaque page sans extension, dans l'ordre de l'arbre. */
function layout(tree: PageMeta[]): Map<string, string[]> {
  const children = Map.groupBy(tree, (page) => page.parentId)
  const paths = new Map<string, string[]>()
  const place = (parentId: string | null, folder: string[]) => {
    const taken = new Set<string>()
    for (const page of children.get(parentId) ?? []) {
      const base = safeName(page.title)
      let name = base
      // Windows et macOS confondent majuscules et minuscules.
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`
      taken.add(name.toLowerCase())
      paths.set(page.id, [...folder, name])
      place(page.id, [...folder, name])
    }
  }
  place(null, [])
  return paths
}

const titleOf = (page: PageMeta): string => page.title.trim() || 'Sans titre'

/** Tout le wiki en Markdown, dans un ZIP produit au fil de la lecture. */
export function exportAll({ pages, files }: { pages: PageStore; files: FileStore }): Readable {
  const zip = new yazl.ZipFile()
  const output = zip.outputStream as Readable
  const tree = pages.tree()
  const byId = new Map(tree.map((page) => [page.id, page]))
  const paths = layout(tree)
  const images = new Set<string>()

  const write = async () => {
    for (const [id, path] of paths) {
      if (output.destroyed) return
      const page = pages.get(id)
      if (!page) continue
      const up = '../'.repeat(path.length - 1)
      const markdown = await toMarkdown(titleOf(page), page.blocks, {
        pageLink(target) {
          const to = paths.get(target)
          return to ? { href: `${up}${to.map(encodeURIComponent).join('/')}.md`, title: titleOf(byId.get(target)!) } : null
        },
        image(url) {
          const file = IMAGE.exec(url)?.[1]
          if (!file || !existsSync(join(files.folder, file))) return url
          images.add(file)
          return `${up}images/${file}`
        },
      })
      zip.addBuffer(Buffer.from(markdown), `${path.join('/')}.md`)
    }
    // Déjà compressées : les recompresser coûterait du temps sans rien gagner.
    for (const file of images) zip.addFile(join(files.folder, file), `images/${file}`, { compress: false })
    zip.end()
  }
  zip.on('error', (error: Error) => output.destroy(error))
  write().catch((error: Error) => output.destroy(error))
  return output
}
