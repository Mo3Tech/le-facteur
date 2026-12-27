import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Page, PagePatch } from '../../shared/types.ts'
import { api, ApiError } from '../api.ts'
import { stored } from '../storage.ts'

/** Modifications pas encore confirmées par le serveur, et la révision sur laquelle elles s'appuient. */
export type Draft = { patch: PagePatch; revision: number }

export type SaveState = {
  status: 'saved' | 'dirty' | 'saving' | 'offline' | 'conflict'
  error: unknown
  /** Brouillon d'une visite précédente, en attente d'une décision. */
  draft: Draft | null
}

type Options = {
  revision: number
  /** `unconfirmed` : envois restés sans réponse, que le serveur a peut-être appliqués. */
  save: (patch: PagePatch, revision: number, unconfirmed: PagePatch[]) => Promise<{ revision: number }>
  storage: { get: () => Draft | null; set: (draft: Draft | null) => void }
  isConflict: (error: unknown) => boolean
  delayMs: number
  retryMs: number
}

export type Autosave = ReturnType<typeof createAutosave>

/**
 * Seul chemin d'écriture d'une page : une demande à la fois, donc jamais de conflit avec soi-même.
 * Le brouillon est écrit sur l'appareil à chaque frappe et n'est effacé qu'après la réponse du serveur.
 */
export function createAutosave({ save, storage, isConflict, delayMs, retryMs, ...initial }: Options) {
  let revision = initial.revision
  let pending: PagePatch = {}
  let sent: PagePatch | null = null
  let unconfirmed: PagePatch[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | null = null
  let closed = false
  let state: SaveState = { status: 'saved', error: null, draft: storage.get() }
  const listeners = new Set<() => void>()

  const unsaved = (): PagePatch => ({ ...sent, ...pending })
  const hasPending = () => Object.keys(pending).length > 0

  function set(next: Partial<SaveState>): void {
    if (Object.entries(next).every(([key, value]) => state[key as keyof SaveState] === value)) return
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  function schedule(ms: number): void {
    clearTimeout(timer)
    if (!closed) timer = setTimeout(flush, ms)
  }

  async function send(): Promise<void> {
    const patch = pending
    sent = patch
    pending = {}
    set({ status: 'saving', error: null })
    try {
      revision = (await save(patch, revision, unconfirmed)).revision
      unconfirmed = []
      sent = null
      storage.set(hasPending() ? { patch: pending, revision } : null)
      set({ status: hasPending() ? 'dirty' : 'saved' })
      if (hasPending()) schedule(delayMs)
    } catch (error) {
      pending = unsaved()
      sent = null
      const conflict = isConflict(error)
      set({ status: conflict ? 'conflict' : 'offline', error })
      if (conflict) return
      unconfirmed.push(patch)
      schedule(retryMs)
    }
  }

  /** Envoie sans attendre le délai. */
  function flush(): void {
    clearTimeout(timer)
    if (running || state.status === 'conflict' || !hasPending()) return
    running = send().finally(() => { running = null })
  }

  function change(patch: PagePatch): void {
    pending = { ...pending, ...patch }
    storage.set({ patch: unsaved(), revision })
    if (state.status === 'conflict') return
    // Un envoi en cours programme lui-même la suite. Hors ligne, la tentative déjà prévue suffit.
    if (running || state.status === 'offline') return
    set({ status: 'dirty' })
    schedule(delayMs)
  }

  return {
    state: () => state,
    revision: () => revision,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    change,
    flush,
    unsaved,
    resumeDraft(): void {
      const { draft } = state
      if (!draft) return
      revision = draft.revision
      set({ draft: null })
      change(draft.patch)
    },
    dropDraft(): void {
      storage.set(null)
      set({ draft: null })
    },
    /** Après un conflit : réécrit nos modifications par-dessus la version du serveur. */
    keepMine(current: number): void {
      revision = current
      set({ status: 'dirty', error: null })
      flush()
    },
    /** Après un conflit : abandonne nos modifications, copiées ailleurs par l'appelant. */
    dropMine(): void {
      pending = {}
      storage.set(null)
    },
    open(): void {
      closed = false
      if (hasPending()) schedule(delayMs)
    },
    /** Envoie ce qui reste, sans nouvelle tentative : en échec, le brouillon sera proposé à la prochaine visite. */
    async close(): Promise<void> {
      closed = true
      clearTimeout(timer)
      if (running) await running
      if (state.status === 'offline') return
      flush()
      await running
    },
  }
}

const closing = new Map<string, Promise<void>>()

/** À attendre avant de relire une page que l'on vient de quitter, sinon son ancienne version revient. */
export const whenSaved = (pageId: string): Promise<void> => closing.get(pageId) ?? Promise.resolve()

export const draftOf = (pageId: string) => stored<Draft | null>(`draft:${pageId}`, null)

export const conflictOf = (error: unknown) => error instanceof ApiError && error.status === 409 ? error.body.current : undefined

/** Vrai quand la page contient déjà ces modifications : le serveur les avait reçues, mais sa réponse s'est perdue. */
export const isApplied = (patch: PagePatch, page: Page): boolean =>
  Object.entries(patch).every(([key, value]) => JSON.stringify(page[key as keyof PagePatch]) === JSON.stringify(value))

async function savePage(pageId: string, patch: PagePatch, revision: number, unconfirmed: PagePatch[]): Promise<{ revision: number }> {
  try {
    return await api.updatePage(pageId, revision, patch)
  } catch (error) {
    const current = conflictOf(error)
    if (current && isApplied(patch, current)) return current
    // La version du serveur vient de nous : la suite du texte peut s'écrire par-dessus.
    if (current && unconfirmed.some((earlier) => isApplied(earlier, current))) return api.updatePage(pageId, current.revision, patch)
    throw error
  }
}

function openDraft(page: Page): ReturnType<typeof draftOf> {
  const storage = draftOf(page.id)
  const draft = storage.get()
  if (draft && isApplied(draft.patch, page)) storage.set(null)
  return storage
}

export function useAutosave(page: Page): { autosave: Autosave; state: SaveState } {
  const pageId = page.id
  const [autosave] = useState(() => createAutosave({
    revision: page.revision,
    save: (patch, base, unconfirmed) => savePage(pageId, patch, base, unconfirmed),
    storage: openDraft(page),
    isConflict: (error) => conflictOf(error) !== undefined,
    delayMs: 1000,
    retryMs: 5000,
  }))

  useEffect(() => {
    autosave.open()
    // iOS peut geler l'app dès qu'elle passe en arrière-plan.
    const onHide = () => { if (document.visibilityState === 'hidden') autosave.flush() }
    window.addEventListener('online', autosave.flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('online', autosave.flush)
      document.removeEventListener('visibilitychange', onHide)
      const done = autosave.close().finally(() => { if (closing.get(pageId) === done) closing.delete(pageId) })
      closing.set(pageId, done)
    }
  }, [autosave, pageId])

  return { autosave, state: useSyncExternalStore(autosave.subscribe, autosave.state) }
}
