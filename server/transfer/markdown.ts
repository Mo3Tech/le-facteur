import { blockLines } from '../../shared/blocks.ts'
import type { Block } from '../../shared/types.ts'

type Node = Record<string, unknown>

async function createConverter() {
  // Chargé au premier usage : le DOM simulé est lourd et inutile au démarrage.
  const [{ ServerBlockNoteEditor }, { getDocument }, { schema }] = await Promise.all([
    import('@blocknote/server-util'), import('@blocknote/server-util/dom'), import('../../shared/schema.ts'),
  ])
  return ServerBlockNoteEditor.create({ schema }, getDocument())
}

let converter: ReturnType<typeof createConverter> | undefined
let queue: Promise<unknown> = Promise.resolve()

/** Le DOM simulé est partagé : une conversion à la fois. */
function convert<T>(work: (editor: Awaited<ReturnType<typeof createConverter>>) => Promise<T>): Promise<T> {
  const next = queue.then(async () => work(await (converter ??= createConverter())))
  queue = next.catch(() => {})
  return next
}

/** Copie de l'arbre où `replace` peut substituer chaque nœud. */
function rewrite(value: unknown, replace: (node: Node) => unknown): unknown {
  if (Array.isArray(value)) return value.flatMap((item) => rewrite(item, replace))
  if (!value || typeof value !== 'object') return value
  const next = replace(value as Node)
  if (Array.isArray(next)) return next
  return Object.fromEntries(Object.entries(next as Node).map(([key, child]) => [key, rewrite(child, replace)]))
}

type ToMarkdown = { pageLink: (pageId: string) => { href: string; title: string } | null; image: (url: string) => string }
const plain = (text: string) => ({ type: 'text', text, styles: {} })

export function toMarkdown(title: string, blocks: Block[], { pageLink, image }: ToMarkdown): Promise<string> {
  const portable = rewrite(blocks, (node) => {
    if (node.type === 'pageLink') {
      const target = pageLink(String((node.props as Node).pageId))
      return target ? { type: 'link', href: target.href, content: [plain(target.title)] } : plain('Page supprimée')
    }
    if (node.type === 'image') {
      const props = node.props as Node
      return { ...node, props: { ...props, url: image(String(props.url ?? '')) } }
    }
    return node
  }) as Block[]
  const heading = { type: 'heading', props: { level: 1 }, content: title }
  return convert((editor) => editor.blocksToMarkdownLossy([heading, ...portable] as Parameters<typeof editor.blocksToMarkdownLossy>[0]))
}

/** Le premier titre de niveau 1 devient le titre de la page, comme dans un export Notion. */
export async function fromMarkdown(markdown: string): Promise<{ title: string | null; blocks: Block[] }> {
  const blocks = await convert((editor) => editor.tryParseMarkdownToBlocks(markdown)) as Block[]
  const [first, ...rest] = blocks
  if (first?.type !== 'heading' || first.props?.level !== 1) return { title: null, blocks }
  return { title: blockLines([{ ...first, children: [] }])[0]?.text ?? '', blocks: [...(first.children ?? []), ...rest] }
}

/** Remplace liens et images. Un lien refusé (null) devient du texte simple. */
export function relink(blocks: Block[], { link, image }: {
  link: (href: string) => { pageId: string } | { href: string } | null
  image: (url: string) => string
}): Block[] {
  return rewrite(blocks, (node) => {
    if (node.type === 'link' && typeof node.href === 'string') {
      const target = link(node.href)
      if (!target) return node.content
      return 'pageId' in target ? { type: 'pageLink', props: { pageId: target.pageId } } : node
    }
    if (node.type === 'image') {
      const props = node.props as Node
      return { ...node, props: { ...props, url: image(String(props.url ?? '')) } }
    }
    return node
  }) as Block[]
}
