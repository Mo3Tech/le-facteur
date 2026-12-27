import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { Block, ImportReport } from '../../shared/types.ts'
import type { Db } from '../db.ts'
import { MAX_FILE_BYTES, UnsupportedFileError } from '../files.ts'
import type { FileStore } from '../files.ts'
import type { PageStore } from '../pages.ts'
import { ImportError, withArchive } from './archive.ts'
import type { ArchiveFile, Limits } from './archive.ts'
import { fromMarkdown, relink } from './markdown.ts'

export { ImportError }

const LIMITS: Limits = { maxBytes: 2 * 1024 ** 3, maxEntries: 50_000 }
const MAX_MARKDOWN = 10 * 1024 * 1024
const IS_IMAGE = /\.(png|jpe?g|webp)$/i
const NOTION_ID = / ([0-9a-f]{32})$/i
const NOTION_URL = /^https:\/\/(?:[\w-]+\.)*notion\.(?:so|site)\/(?:[^?#]*[/-])?([0-9a-f]{32})(?:[?#]|$)/i

/** Page à créer. `file` manque pour un dossier qui n'a pas de page à son nom. */
type Draft = { id: string; parent: Draft | null; name: string; dir: string; file?: ArchiveFile; title: string; blocks: Block[] }
type Target = { db: Db; pages: PageStore; files: FileStore }

const withoutExtension = (path: string): string => path.replace(/\.md$/i, '')
const cleanName = (path: string): string => posix.basename(path).replace(NOTION_ID, '')

function decode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Dossier d'emballage commun à tout l'export (« Export-… »), à ne pas transformer en page. */
function wrapper(files: ArchiveFile[]): string {
  const [first] = files[0]!.path.split('/')
  const isShared = files.every((file) => file.path.startsWith(`${first}/`))
  return isShared ? first! : '.'
}

/** Relie chaque fichier Markdown à son parent d'après les dossiers. */
function planPages(files: ArchiveFile[]): Draft[] {
  const root = wrapper(files)
  const drafts: Draft[] = files.map((file) => {
    const dir = withoutExtension(file.path)
    return { id: randomUUID(), parent: null, name: cleanName(dir), dir, file, title: '', blocks: [] }
  })
  const byDir = new Map(drafts.map((draft) => [draft.dir, draft]))
  // Certains exports retirent l'identifiant du dossier mais pas celui du fichier.
  const byCleanDir = Map.groupBy(drafts, (draft) => posix.join(posix.dirname(draft.dir), draft.name))
  const folders: Draft[] = []

  const ownerOf = (dir: string): Draft | null => {
    if (dir === '.' || dir === root) return null
    const twins = byCleanDir.get(dir)
    const known = byDir.get(dir) ?? (twins?.length === 1 ? twins[0] : undefined)
    if (known) return known
    const folder: Draft = { id: randomUUID(), parent: ownerOf(posix.dirname(dir)), name: cleanName(dir), dir, title: cleanName(dir), blocks: [] }
    byDir.set(dir, folder)
    folders.push(folder)
    return folder
  }
  for (const draft of drafts) draft.parent = ownerOf(posix.dirname(draft.dir))
  return [...drafts, ...folders]
}

function parentsFirst(drafts: Draft[]): Draft[] {
  const done = new Set<Draft>()
  const add = (draft: Draft) => {
    if (done.has(draft)) return
    if (draft.parent) add(draft.parent)
    done.add(draft)
  }
  drafts.forEach(add)
  return [...done]
}

const localDate = (time: number): string => {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

/** Tout ou rien : les pages arrivent ensemble sous une page « Import du… », sans toucher aux autres. */
export function importZip({ db, pages, files }: Target, path: string, limits: Partial<Limits> = {}, now: number = Date.now()): Promise<ImportReport> {
  return withArchive(path, { ...LIMITS, ...limits }, async (entries) => {
    const skipped: ImportReport['skipped'] = []
    const skip = (file: ArchiveFile, reason: string) => skipped.push({ path: file.path, reason })
    const markdown: ArchiveFile[] = []
    const images = new Map<string, ArchiveFile>()
    for (const file of entries) {
      if (/\.md$/i.test(file.path)) {
        if (file.size > MAX_MARKDOWN) skip(file, 'Page de plus de 10 Mo')
        else markdown.push(file)
      } else if (IS_IMAGE.test(file.path)) images.set(file.path, file)
      else if (/\.zip$/i.test(file.path)) skip(file, 'ZIP trop imbriqué')
      else if (/\.csv$/i.test(file.path)) skip(file, 'Base de données : ses pages sont importées, pas le tableau')
      else skip(file, 'Type de fichier non pris en charge')
    }
    if (!markdown.length) throw new ImportError('Aucune page Markdown dans ce fichier. Dans Notion, choisissez l’export « Markdown & CSV ».')

    const drafts = planPages(markdown)
    const byPath = new Map(drafts.filter((draft) => draft.file).map((draft) => [draft.file!.path, draft.id]))
    const byNotionId = new Map(drafts.flatMap((draft) => {
      const id = NOTION_ID.exec(draft.dir)?.[1]?.toLowerCase()
      return id ? [[id, draft.id] as const] : []
    }))
    const saved: string[] = []
    const urls = new Map<string, string>()

    try {
      for (const draft of drafts) {
        if (!draft.file) continue
        const folder = posix.dirname(draft.file.path)
        const resolve = (href: string) => posix.join(folder, decode(href.split(/[?#]/)[0]!)).normalize('NFC')
        const { title, blocks } = await fromMarkdown((await draft.file.read()).toString('utf8'))
        draft.title = (title ?? draft.name).slice(0, 2000)

        const wanted = new Set<string>()
        relink(blocks, { link: () => null, image: (url) => { wanted.add(resolve(url)); return url } })
        for (const imagePath of wanted) {
          const image = images.get(imagePath)
          if (!image || urls.has(imagePath)) continue
          images.delete(imagePath)
          if (image.size > MAX_FILE_BYTES) { skip(image, 'Image de plus de 50 Mo'); continue }
          try {
            const { id, url } = await files.save(await image.read())
            saved.push(id)
            urls.set(imagePath, url)
          } catch (error) {
            if (!(error instanceof UnsupportedFileError)) throw error
            skip(image, 'Image illisible')
          }
        }
        draft.blocks = relink(blocks, {
          image: (url) => urls.get(resolve(url)) ?? url,
          link: (href) => {
            const pageId = byNotionId.get(NOTION_URL.exec(href)?.[1]?.toLowerCase() ?? '') ?? byPath.get(resolve(href))
            if (pageId) return { pageId }
            return /^[a-z][a-z\d+.-]*:/i.test(href) ? { href } : null
          },
        })
      }
      for (const image of images.values()) skip(image, 'Image utilisée par aucune page')

      db.tx(() => {
        const top = pages.create({ title: `Import du ${localDate(now)}` })
        for (const { id, parent, title, blocks } of parentsFirst(drafts)) pages.create({ id, parentId: parent?.id ?? top.id, title, blocks })
      })
      return { pages: drafts.length, images: saved.length, skipped }
    } catch (error) {
      await Promise.all(saved.map((id) => files.remove(id)))
      throw error
    }
  })
}
