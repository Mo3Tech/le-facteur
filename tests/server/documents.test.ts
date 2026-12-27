import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { openDb } from '../../server/db.ts'
import { Documents, InvalidUpdateError, ReplacedError } from '../../server/documents.ts'
import { NotFoundError, PageStore } from '../../server/pages.ts'
import { CONTENT, META } from '../../shared/document.ts'
import type { Block } from '../../shared/types.ts'

const para = (id: string, text: string): Block => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] })

function setup() {
  const db = openDb(':memory:')
  const changed: string[] = []
  const pages = new PageStore(db, (id) => changed.push(id))
  return { db, pages, documents: new Documents(db, pages), changed }
}

/** Un onglet : sa propre copie du document. */
async function tab(documents: Documents, id: string) {
  const { state, epoch } = await documents.get(id)
  const doc = new Y.Doc()
  Y.applyUpdate(doc, state)
  const known = Y.encodeStateVector(doc)
  const texts: Y.XmlText[] = []
  const walk = (node: Y.XmlFragment | Y.XmlElement) => node.toArray().forEach((child) => child instanceof Y.XmlText ? texts.push(child) : walk(child as Y.XmlElement))
  walk(doc.getXmlFragment(CONTENT))
  return {
    doc, epoch, texts, meta: doc.getMap(META),
    sync: async () => {
      const update = Y.encodeStateAsUpdate(doc, known)
      const reply = await documents.sync(id, epoch, update, Y.encodeStateVector(doc))
      Y.applyUpdate(doc, Buffer.from(reply.update, 'base64'))
      return update
    },
  }
}
const text = (blocks: Block[] | undefined) => (blocks ?? []).map((block) => (block.content as { text: string }[]).map((part) => part.text).join(''))

test('le document créé garde les blocs, leurs identifiants et les métadonnées', async () => {
  const { pages, documents, changed } = setup()
  const { id } = pages.create({ title: 'Notes', icon: '📦', blocks: [para('a', 'Un'), para('b', 'Deux')] })
  const one = await tab(documents, id)
  one.texts[0]!.insert(2, ' alpha')
  one.meta.set('title', 'Notes du soir')
  one.meta.set('favorite', true)
  await one.sync()
  const page = pages.get(id)!
  assert.deepEqual(page.blocks.map((block) => block.id), ['a', 'b'])
  assert.deepEqual(text(page.blocks), ['Un alpha', 'Deux'])
  assert.deepEqual([page.title, page.icon, page.favorite, page.revision], ['Notes du soir', '📦', true, 2])
  assert.deepEqual(changed, [id, id], 'la recherche est mise à jour')
})

test('deux onglets modifient la même ligne : les deux textes restent, dans le même ordre partout', async () => {
  const { pages, documents } = setup()
  const { id } = pages.create({ blocks: [para('a', 'commun')] })
  const [one, two] = [await tab(documents, id), await tab(documents, id)]
  one.texts[0]!.insert(6, ' alpha')
  two.texts[0]!.insert(0, 'bravo ')
  await one.sync()
  await two.sync()
  await one.sync()
  assert.deepEqual(text(pages.get(id)?.blocks), ['bravo commun alpha'])
  assert.equal(one.texts[0]!.toString(), two.texts[0]!.toString())
})

test('un envoi répété ne change rien, une suppression seule est enregistrée', async () => {
  const { pages, documents } = setup()
  const { id } = pages.create({ blocks: [para('a', 'commun')] })
  const one = await tab(documents, id)
  await one.sync()
  assert.equal(pages.get(id)?.revision, 1)
  one.texts[0]!.delete(0, 3)
  await one.sync()
  await one.sync()
  assert.equal(pages.get(id)?.revision, 2)
  assert.deepEqual(text(pages.get(id)?.blocks), ['mun'])
})

test('une réécriture hors de l’éditeur change de lignée : l’ancienne est refusée au lieu de doubler le texte', async () => {
  const { pages, documents } = setup()
  const { id } = pages.create({ blocks: [para('a', 'avant')] })
  const one = await tab(documents, id)
  pages.update(id, { blocks: [para('a', 'après')] })
  await assert.rejects(one.sync(), ReplacedError)
  assert.deepEqual(text(pages.get(id)?.blocks), ['après'])
  assert.notEqual((await documents.get(id)).epoch, one.epoch)
})

test('envoi illisible ou page absente : rien n’est modifié', async () => {
  const { pages, documents } = setup()
  const { id } = pages.create({ blocks: [para('a', 'texte')] })
  const { epoch } = await documents.get(id)
  await assert.rejects(documents.sync(id, epoch, Buffer.from('ffffffff', 'hex'), Buffer.from([0])), InvalidUpdateError)
  await assert.rejects(documents.sync('absente', epoch, Buffer.from([0, 0]), Buffer.from([0])), NotFoundError)
  assert.equal(pages.get(id)?.revision, 1)
})

test('un document que la conversion refuse est gardé, et réparé par l’envoi suivant', async () => {
  const { pages, documents } = setup()
  const { id } = pages.create({ blocks: [para('a', 'texte')] })
  const one = await tab(documents, id)
  const broken = new Y.XmlElement('inconnu')
  one.doc.getXmlFragment(CONTENT).insert(0, [broken])
  one.meta.set('title', 'Gardé')
  await one.sync()
  assert.equal(pages.get(id)?.title, 'Gardé')
  assert.deepEqual(text(pages.get(id)?.blocks), ['texte'])
  one.doc.getXmlFragment(CONTENT).delete(0, 1)
  one.texts[0]!.insert(5, ' réparé')
  await one.sync()
  assert.deepEqual(text(pages.get(id)?.blocks), ['texte réparé'])
})
