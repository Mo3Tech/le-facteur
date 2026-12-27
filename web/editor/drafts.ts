import type { Block, PagePatch } from '../../shared/types.ts'
import type { Recovered } from './sync.ts'

type Saved = { epoch: string; update: string }
/** Brouillon écrit avant l'édition fusionnée. */
type Legacy = { patch: PagePatch }

const prefix = (pageId: string) => `facteur:draft:${pageId}`

/** Clé et contenu brut de chaque brouillon de la page. Un stockage bloqué équivaut à aucun brouillon. */
function entries(pageId: string): { key: string; raw: string }[] {
  try {
    return Object.keys(localStorage)
      .filter((key) => key === prefix(pageId) || key.startsWith(`${prefix(pageId)}:`))
      .map((key) => ({ key, raw: localStorage.getItem(key) ?? '' }))
  } catch {
    return []
  }
}

function parse(raw: string): Partial<Saved & Legacy> {
  try {
    return JSON.parse(raw) as Partial<Saved & Legacy>
  } catch {
    return {}
  }
}

function write(key: string, raw: string | null): void {
  try {
    if (raw === null) localStorage.removeItem(key)
    else localStorage.setItem(key, raw)
  } catch { /* stockage plein ou bloqué : l'envoi au serveur reste la voie normale */ }
}

/** Brouillons de cet onglet, et ceux que d'autres onglets ont laissés pour la même lignée du document. */
export function draftsOf(pageId: string, epoch: string) {
  const own = `${prefix(pageId)}:${crypto.randomUUID()}`
  return {
    save: (update: Uint8Array | null) => write(own, update && JSON.stringify({ epoch, update: update.toBase64() } satisfies Saved)),
    recover: (): Recovered[] => entries(pageId).flatMap(({ key, raw }) => {
      const saved = parse(raw)
      if (key === own || saved.epoch !== epoch || !saved.update) return []
      return [{
        update: Uint8Array.fromBase64(saved.update),
        // Un onglet encore ouvert a pu écrire depuis : sa version plus récente reste.
        forget: () => { if (entries(pageId).some((entry) => entry.key === key && entry.raw === raw)) write(key, null) },
      }]
    }),
  }
}

export type Orphan = { update: Uint8Array } | { title?: string; blocks: Block[] }

/**
 * Retire et renvoie les brouillons que l'on ne peut plus fusionner : la page a été remplacée depuis.
 * `putBack` les remet si la suite échoue.
 */
export function takeOrphans(pageId: string, epoch: string): { orphans: Orphan[]; putBack: () => void } {
  const taken = entries(pageId).filter(({ raw }) => parse(raw).epoch !== epoch)
  for (const { key } of taken) write(key, null)
  const orphans = taken.flatMap(({ raw }): Orphan[] => {
    const { update, patch } = parse(raw)
    if (update) return [{ update: Uint8Array.fromBase64(update) }]
    return patch?.blocks ? [{ title: patch.title, blocks: patch.blocks }] : []
  })
  return { orphans, putBack: () => { for (const { key, raw } of taken) write(key, raw) } }
}
