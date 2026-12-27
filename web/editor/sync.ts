import * as Y from 'yjs'

export type SyncState = { status: 'saved' | 'dirty' | 'saving' | 'offline' | 'replaced'; error: unknown }

/** Modifications retrouvées d'un onglet fermé trop tôt. `forget` les efface, sauf si l'onglet les a complétées depuis. */
export type Recovered = { update: Uint8Array; forget: () => void }

type Options = {
  doc: Y.Doc
  /** Envoie ce que le serveur n'a pas, reçoit ce que l'onglet n'a pas. */
  send: (update: Uint8Array, vector: Uint8Array) => Promise<Uint8Array>
  /** Copie du document sur l'appareil tant que le serveur n'a pas confirmé. Chaque onglet a la sienne. */
  drafts: { save: (update: Uint8Array | null) => void; recover: () => Recovered[] }
  /** Relie les onglets du même navigateur. */
  channel: Pick<BroadcastChannel, 'postMessage' | 'close' | 'onmessage'> | null
  isReplaced: (error: unknown) => boolean
  delayMs: number
  retryMs: number
}

type Message = { kind: 'hello'; vector: Uint8Array } | { kind: 'update'; update: Uint8Array }

export type Sync = ReturnType<typeof createSync>

const FROM_SERVER = Symbol('serveur')
const FROM_TAB = Symbol('onglet')

/**
 * Seul chemin d'enregistrement d'une page. Le document fusionne les modifications de tous les onglets :
 * il n'y a jamais de version à choisir, et renvoyer deux fois la même chose est sans effet.
 */
export function createSync({ doc, send, drafts, channel, isReplaced, delayMs, retryMs }: Options) {
  // Ce que le serveur possède à coup sûr. L'envoi part de là, et contient donc aussi le texte reçu d'un onglet
  // qui n'a pas pu l'enregistrer.
  let known = Y.encodeStateVector(doc)
  let isDirty = false
  let recovered: Recovered[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | null = null
  let isClosed = true
  let state: SyncState = { status: 'saved', error: null }
  const listeners = new Set<() => void>()

  function set(next: SyncState): void {
    if (next.status === state.status && next.error === state.error) return
    state = next
    for (const listener of listeners) listener()
  }

  function schedule(ms: number): void {
    clearTimeout(timer)
    if (!isClosed) timer = setTimeout(flush, ms)
  }

  async function exchange(): Promise<void> {
    const wasDirty = isDirty
    const sent = recovered
    const vector = Y.encodeStateVector(doc)
    isDirty = false
    if (wasDirty) set({ status: 'saving', error: null })
    try {
      const missing = await send(Y.encodeStateAsUpdate(doc, known), vector)
      known = vector
      Y.applyUpdate(doc, missing, FROM_SERVER)
      for (const { forget } of sent) forget()
      recovered = recovered.filter((entry) => !sent.includes(entry))
      if (!isDirty) drafts.save(null)
      set({ status: isDirty ? 'dirty' : 'saved', error: null })
      if (isDirty) schedule(delayMs)
    } catch (error) {
      isDirty ||= wasDirty
      if (isReplaced(error)) set({ status: 'replaced', error })
      // Une simple lecture ratée ne met aucun texte en danger : inutile d'alerter.
      else if (isDirty) {
        set({ status: 'offline', error })
        schedule(retryMs)
      }
    }
  }

  function start(): void {
    clearTimeout(timer)
    if (running || state.status === 'replaced') return
    running = exchange().finally(() => { running = null })
  }

  /** Envoie sans attendre le délai. */
  function flush(): void {
    if (isDirty) start()
  }

  function onUpdate(update: Uint8Array, origin: unknown): void {
    if (origin !== FROM_TAB) channel?.postMessage({ kind: 'update', update } satisfies Message)
    if (origin === FROM_TAB || origin === FROM_SERVER) return
    isDirty = true
    drafts.save(Y.encodeStateAsUpdate(doc))
    // Un envoi en cours programme lui-même la suite. Hors ligne, la tentative déjà prévue suffit.
    if (running || state.status === 'offline' || state.status === 'replaced') return
    set({ status: 'dirty', error: null })
    schedule(delayMs)
  }

  function onMessage({ data }: MessageEvent<Message>): void {
    if (data.kind === 'update') Y.applyUpdate(doc, data.update, FROM_TAB)
    else channel?.postMessage({ kind: 'update', update: Y.encodeStateAsUpdate(doc, data.vector) } satisfies Message)
  }

  return {
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    flush,
    hasUnsaved: () => isDirty,
    /** Oublie les modifications en attente, que l'appelant a gardées ailleurs. */
    release(): void {
      isDirty = false
      drafts.save(null)
    },
    /** Récupère les modifications faites ailleurs, et envoie les nôtres s'il y en a. */
    pull: start,
    open(): void {
      isClosed = false
      doc.on('update', onUpdate)
      if (channel) {
        channel.onmessage = onMessage
        channel.postMessage({ kind: 'hello', vector: Y.encodeStateVector(doc) } satisfies Message)
      }
      const found = drafts.recover()
      recovered.push(...found)
      for (const { update } of found) Y.applyUpdate(doc, update)
      // Une suppression retrouvée peut être déjà connue : l'envoi confirme, puis efface la copie.
      if (found.length) isDirty = true
      if (isDirty) schedule(0)
    },
    /** Envoie ce qui reste, sans nouvelle tentative : en échec, la copie locale sera fusionnée à la prochaine visite. */
    async close(): Promise<void> {
      isClosed = true
      clearTimeout(timer)
      if (running) await running
      if (state.status !== 'offline') flush()
      await running
      if (!isClosed) return
      doc.off('update', onUpdate)
      channel?.close()
    },
  }
}
