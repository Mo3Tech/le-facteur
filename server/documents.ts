import { randomUUID } from 'node:crypto'
import * as Y from 'yjs'
import { CONTENT, META } from '../shared/document.ts'
import type { Block, SyncReply } from '../shared/types.ts'
import { loadConverter } from './converter.ts'
import type { Converter } from './converter.ts'
import type { Db } from './db.ts'
import type { PageStore } from './pages.ts'

export class InvalidUpdateError extends Error {}
/** Le document a été remplacé : fusionner deux lignées doublerait le texte. */
export class ReplacedError extends Error {}

const MAX_TITLE = 2000
const MAX_ICON = 32

function open(state: Uint8Array): Y.Doc {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, state)
  return doc
}

/** Documents Yjs des pages. Les autres modules ne lisent que les blocs et le titre, déduits ici à chaque envoi. */
export class Documents {
  #db: Db
  #pages: PageStore

  constructor(db: Db, pages: PageStore) {
    this.#db = db
    this.#pages = pages
  }

  /** Le document d'une page, créé à partir de ses blocs à la première ouverture. */
  async get(id: string): Promise<{ state: Uint8Array; epoch: string }> {
    // Une page déjà ouverte s'affiche sans attendre le convertisseur.
    return this.#stored(id) ?? this.#create(id, await loadConverter())
  }

  /**
   * Fusionne ce que l'appelant a de nouveau et répond ce qui lui manque.
   * Le même envoi peut arriver deux fois ou dans le désordre sans conséquence.
   */
  async sync(id: string, epoch: string, update: Uint8Array, vector: Uint8Array): Promise<SyncReply> {
    const converter = await loadConverter()
    return this.#db.tx(() => {
      const current = this.#stored(id) ?? this.#create(id, converter)
      if (current.epoch !== epoch) throw new ReplacedError('La page a été remplacée')
      const doc = open(current.state)
      const before = Y.snapshot(doc)
      let missing: Uint8Array
      try {
        Y.applyUpdate(doc, update)
        missing = Y.encodeStateAsUpdate(doc, vector)
      } catch {
        throw new InvalidUpdateError('Modification illisible')
      }
      if (!Y.equalSnapshots(before, Y.snapshot(doc))) this.#save(id, doc, converter)
      return { update: Buffer.from(missing).toString('base64') }
    })
  }

  #stored(id: string): { state: Uint8Array; epoch: string } | null {
    this.#pages.require(id)
    const row = this.#db.get<{ doc: Uint8Array | null; epoch: string | null }>('SELECT doc, epoch FROM pages WHERE id = ?', id)!
    return row.doc && row.epoch ? { state: row.doc, epoch: row.epoch } : null
  }

  #create(id: string, converter: Converter): { state: Uint8Array; epoch: string } {
    // Une autre demande a pu le créer pendant le chargement du convertisseur.
    const existing = this.#stored(id)
    if (existing) return existing
    const page = this.#pages.require(id)
    const blocks = page.blocks.length ? page.blocks : [{ type: 'paragraph' }]
    const doc = converter.blocksToYDoc(blocks as Parameters<Converter['blocksToYDoc']>[0], CONTENT)
    const meta = doc.getMap(META)
    meta.set('title', page.title)
    meta.set('icon', page.icon)
    meta.set('favorite', page.favorite)
    const created = { state: Y.encodeStateAsUpdate(doc), epoch: randomUUID() }
    this.#db.run('UPDATE pages SET doc = ?, epoch = ? WHERE id = ?', created.state, created.epoch, id)
    return created
  }

  #save(id: string, doc: Y.Doc, converter: Converter): void {
    const page = this.#pages.require(id)
    const meta = doc.getMap(META)
    const [title, icon, favorite] = [meta.get('title'), meta.get('icon'), meta.get('favorite')]
    let blocks = page.blocks
    try {
      blocks = converter.yDocToBlocks(doc, CONTENT) as Block[]
    } catch {
      // Une fusion peut laisser un bloc incomplet, que l'éditeur répare à l'affichage. Refuser l'envoi bloquerait
      // l'enregistrement; la recherche garde l'ancien texte jusqu'à la réparation, qui arrive par le même chemin.
    }
    this.#pages.derive(id, {
      title: typeof title === 'string' ? title.slice(0, MAX_TITLE) : page.title,
      icon: typeof icon === 'string' ? icon.slice(0, MAX_ICON) : null,
      favorite: favorite === true,
      blocks,
    })
    this.#db.run('UPDATE pages SET doc = ? WHERE id = ?', Y.encodeStateAsUpdate(doc), id)
  }
}
