export type Block = {
  id: string
  type: string
  props?: Record<string, unknown>
  content?: unknown
  children?: Block[]
}

export type PageMeta = {
  id: string
  parentId: string | null
  title: string
  icon: string | null
  favorite: boolean
  position: number
  updatedAt: number
  openedAt: number | null
}

export type Page = PageMeta & { blocks: Block[]; revision: number }

export type PagePatch = {
  title?: string
  icon?: string | null
  favorite?: boolean
  blocks?: Block[]
}
