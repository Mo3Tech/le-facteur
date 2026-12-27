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

export type SnippetPart = { text: string; match: boolean }

export type Hit = {
  kind: 'page'
  pageId: string
  title: string
  icon: string | null
  path: string[]
  blockId: string | null
  snippet: SnippetPart[]
}

export type SearchResult = {
  hits: Hit[]
  near: { term: string; hits: Hit[] } | null
  tookMs: number
}

export type PageRef = { id: string; title: string; icon: string | null }

/** `doc` : document Yjs en base64. `epoch` : sa lignée, qui change s'il est remplacé. */
export type PageView = Page & { path: PageRef[]; backlinks: PageMeta[]; doc: string; epoch: string }

/** `update` : modifications Yjs en base64 que l'appelant n'avait pas. */
export type SyncReply = { update: string }

export type HomeData = { recents: PageMeta[]; favorites: PageMeta[]; tree: PageMeta[] }

export type Session = { configured: boolean; authenticated: boolean; canSetup: boolean }

export type BackupStatus = { folder: string; last: string | null; count: number; error: string | null }

export type ImportReport = { pages: number; images: number; skipped: { path: string; reason: string }[] }

/** Ce que l'application Windows met à disposition de la page. Absent dans un navigateur. */
export type DesktopBridge = {
  setTheme: (theme: 'system' | 'light' | 'dark') => void
  terminal: {
    start: (cols: number, rows: number) => Promise<void>
    input: (data: string) => void
    resize: (cols: number, rows: number) => void
    onData: (run: (data: string) => void) => () => void
    onExit: (run: () => void) => () => void
  }
}
