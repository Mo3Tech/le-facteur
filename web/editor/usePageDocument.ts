import { BlockNoteEditor } from '@blocknote/core'
import { yDocToBlocks } from '@blocknote/core/yjs'
import { useEffect, useState, useSyncExternalStore } from 'react'
import * as Y from 'yjs'
import { CONTENT, META } from '../../shared/document.ts'
import type { Block, PageView } from '../../shared/types.ts'
import { api, ApiError } from '../api.ts'
import { draftsOf, takeOrphans } from './drafts.ts'
import { editorSchema } from './PageLink.tsx'
import { createSync } from './sync.ts'
import type { Sync, SyncState } from './sync.ts'

export type Meta = { title: string; icon: string | null; favorite: boolean }

const closing = new Map<string, Promise<void>>()

/** À attendre avant de relire une page que l'on vient de quitter, sinon son ancienne version revient. */
export const whenSaved = (pageId: string): Promise<void> => closing.get(pageId) ?? Promise.resolve()

const toBlocks = (doc: Y.Doc) => yDocToBlocks(BlockNoteEditor.create({ schema: editorSchema }), doc, CONTENT) as Block[]

const readMeta = (doc: Y.Doc): Meta => {
  const meta = doc.getMap(META)
  return { title: String(meta.get('title') ?? ''), icon: (meta.get('icon') as string | null) ?? null, favorite: meta.get('favorite') === true }
}

/** Garde dans une nouvelle page, à côté de l'originale, un texte que l'on ne peut plus fusionner. */
export async function keepAsCopy(page: { parentId: string | null }, source: { title: string; blocks: Block[] }): Promise<void> {
  await api.createPage({ parentId: page.parentId ?? undefined, title: `${source.title || 'Sans titre'} (texte retrouvé)`, blocks: source.blocks })
}

export const copyDocument = (page: PageView, doc: Y.Doc): Promise<void> => keepAsCopy(page, { title: readMeta(doc).title, blocks: toBlocks(doc) })

/** Sauve les brouillons d'une version remplacée de la page. Renvoie leur nombre. */
export async function rescueOrphans(page: PageView): Promise<number> {
  const { orphans, putBack } = takeOrphans(page.id, page.epoch)
  try {
    for (const orphan of orphans) {
      if ('blocks' in orphan) {
        await keepAsCopy(page, { title: orphan.title ?? page.title, blocks: orphan.blocks })
        continue
      }
      const doc = new Y.Doc()
      Y.applyUpdate(doc, orphan.update)
      await copyDocument(page, doc)
    }
  } catch (error) {
    putBack()
    throw error
  }
  return orphans.length
}

function createPageDocument(page: PageView) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Uint8Array.fromBase64(page.doc))
  const sync = createSync({
    doc,
    send: async (update, vector) => Uint8Array.fromBase64(
      (await api.syncPage(page.id, { epoch: page.epoch, update: update.toBase64(), vector: vector.toBase64() })).update,
    ),
    drafts: draftsOf(page.id, page.epoch),
    channel: 'BroadcastChannel' in globalThis ? new BroadcastChannel(`facteur:${page.id}:${page.epoch}`) : null,
    isReplaced: (error) => error instanceof ApiError && error.status === 409,
    delayMs: 1000,
    retryMs: 5000,
  })
  let meta = readMeta(doc)
  return {
    doc, sync,
    content: doc.getXmlFragment(CONTENT),
    meta: () => meta,
    subscribeMeta(listener: () => void) {
      const onChange = () => { meta = readMeta(doc); listener() }
      doc.getMap(META).observe(onChange)
      return () => doc.getMap(META).unobserve(onChange)
    },
    setMeta: (patch: Partial<Meta>) => doc.transact(() => {
      for (const [key, value] of Object.entries(patch)) doc.getMap(META).set(key, value)
    }),
  }
}

export type PageDocument = ReturnType<typeof createPageDocument>

export function usePageDocument(page: PageView): { document: PageDocument; state: SyncState; meta: Meta } {
  const pageId = page.id
  const [document_] = useState(() => createPageDocument(page))
  const { sync }: { sync: Sync } = document_

  useEffect(() => {
    sync.open()
    // Le système peut geler une page passée en arrière-plan; au retour, elle reprend ce qui a changé ailleurs.
    const onVisibility = () => document.visibilityState === 'hidden' ? sync.flush() : sync.pull()
    window.addEventListener('online', sync.pull)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('online', sync.pull)
      document.removeEventListener('visibilitychange', onVisibility)
      const done = sync.close().finally(() => { if (closing.get(pageId) === done) closing.delete(pageId) })
      closing.set(pageId, done)
    }
  }, [sync, pageId])

  return {
    document: document_,
    state: useSyncExternalStore(sync.subscribe, sync.state),
    meta: useSyncExternalStore(document_.subscribeMeta, document_.meta),
  }
}
