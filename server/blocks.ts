import type { Block } from '../shared/types.ts'

type Node = Record<string, unknown>

function visit(value: unknown, onNode: (node: Node) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) visit(item, onNode)
  } else if (value && typeof value === 'object') {
    onNode(value as Node)
  }
}

function inlineText(content: unknown): string {
  if (typeof content === 'string') return content
  let out = ''
  visit(content, (node) => {
    if (typeof node.text === 'string') out += node.text
    else if (node.type === 'link') out += inlineText(node.content)
  })
  return out
}

function tableText(content: Node): string {
  const cells: string[] = []
  visit(content.rows, (row) => {
    for (const cell of (row.cells as unknown[]) ?? []) {
      const isWrapped = cell && typeof cell === 'object' && !Array.isArray(cell)
      cells.push(inlineText(isWrapped ? (cell as Node).content : cell))
    }
  })
  return cells.join(' ')
}

function blockText(block: Block): string {
  const content = block.content as Node | undefined
  const raw = content && !Array.isArray(content) && content.type === 'tableContent'
    ? tableText(content)
    : inlineText(block.content)
  return raw.replace(/\s+/g, ' ').trim()
}

export function blockLines(blocks: Block[]): { blockId: string; text: string }[] {
  return blocks.flatMap((block) => {
    const text = blockText(block)
    const own = text ? [{ blockId: block.id, text }] : []
    return [...own, ...blockLines(block.children ?? [])]
  })
}

export function blocksToText(blocks: Block[]): string {
  return blockLines(blocks).map((line) => line.text).join('\n')
}

export function linkedPageIds(blocks: Block[]): string[] {
  const found = new Set<string>()
  // Parcours générique : un lien peut se trouver dans un paragraphe, une cellule ou un sous-bloc.
  const walk = (value: unknown): void => visit(value, (node) => {
    if (node.type === 'pageLink') {
      const pageId = (node.props as Node | undefined)?.pageId
      if (typeof pageId === 'string') found.add(pageId)
    }
    for (const child of Object.values(node)) walk(child)
  })
  walk(blocks)
  return [...found]
}
