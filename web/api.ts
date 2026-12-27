import type { BackupStatus, Block, HomeData, ImportReport, Page, PageMeta, PagePatch, PageView, SearchResult, Session } from '../shared/types.ts'

export class ApiError extends Error {
  readonly status: number
  readonly body: { error?: string; current?: Page }
  constructor(status: number, body: { error?: string; current?: Page }) {
    super(body.error ?? 'Erreur interne')
    this.status = status
    this.body = body
  }
}

/** Le serveur n'a pas répondu : PC éteint, réseau coupé ou Tailscale déconnecté. */
export class OfflineError extends Error {
  constructor() {
    super('Impossible de joindre le wiki. Vérifiez que le PC est allumé et connecté.')
  }
}

export const SESSION_CLOSED = 'facteur:session-closed'

async function send<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const isFile = body instanceof Blob
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      signal,
      headers: body === undefined ? undefined : { 'content-type': isFile ? (path === '/import' ? 'application/zip' : 'application/octet-stream') : 'application/json' },
      body: body === undefined ? undefined : isFile ? body : JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new OfflineError()
  }
  const data: unknown = await response.json().catch(() => ({}))
  if (response.ok) return data as T
  if (response.status === 401 && path !== '/login') window.dispatchEvent(new Event(SESSION_CLOSED))
  throw new ApiError(response.status, data as { error?: string; current?: Page })
}

const page = (id: string): string => `/pages/${encodeURIComponent(id)}`

export const api = {
  session: () => send<Session>('GET', '/session'),
  setup: (password: string) => send('POST', '/setup', { password }),
  login: (password: string) => send('POST', '/login', { password }),
  logout: () => send('POST', '/logout'),
  changePassword: (current: string, next: string) => send('POST', '/password', { current, next }),
  home: () => send<HomeData>('GET', '/home'),
  getPage: (id: string, signal?: AbortSignal) => send<PageView>('GET', page(id), undefined, signal),
  createPage: (input: { parentId?: string; title?: string; icon?: string; blocks?: Block[] }) => send<Page>('POST', '/pages', input),
  updatePage: (id: string, revision: number, patch: PagePatch) => send<Page>('PATCH', page(id), { revision, ...patch }),
  movePage: (id: string, parentId: string | null, position: number) => send('POST', `${page(id)}/move`, { parentId, position }),
  trashPage: (id: string) => send<{ trashed: string[] }>('DELETE', page(id)),
  restorePage: (id: string) => send('POST', `${page(id)}/restore`),
  importZip: (file: Blob) => send<ImportReport>('POST', '/import', file),
  emptyTrash: () => send('DELETE', '/trash'),
  trash: () => send<PageMeta[]>('GET', '/trash'),
  search: (q: string, exact: boolean, signal?: AbortSignal) =>
    send<SearchResult>('GET', `/search?${new URLSearchParams({ q, exact: String(exact) })}`, undefined, signal),
  upload: (file: Blob) => send<{ id: string; url: string }>('POST', '/files', file),
  backup: () => send<BackupStatus>('GET', '/backup'),
  runBackup: () => send<BackupStatus>('POST', '/backup'),
}

export const errorMessage = (error: unknown): string =>
  error instanceof ApiError || error instanceof OfflineError ? error.message : 'Une erreur inattendue est survenue.'
