import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Block } from '../../shared/types.ts'
import { openDb } from '../../server/db.ts'
import { ConflictError, CycleError, PageStore } from '../../server/pages.ts'
import { blockLines, blocksToText, linkedPageIds } from '../../server/blocks.ts'

const para = (id: string, text: string, children: Block[] = []): Block => ({
  id, type: 'paragraph', content: [{ type: 'text', text, styles: {} }], children,
})
const linkTo = (pageId: string): Block => ({
  id: `l-${pageId}`, type: 'paragraph', content: [{ type: 'pageLink', props: { pageId } }],
})
const store = () => new PageStore(openDb(':memory:'))
const ids = (list: { id: string }[]) => list.map((p) => p.id)

test('create puis get rend le contenu, à la révision 1', () => {
  const s = store()
  const p = s.create({ title: 'VPN', icon: '🔐', blocks: [para('a', 'Texte')] })
  const got = s.get(p.id)
  assert.equal(got?.title, 'VPN')
  assert.equal(got?.icon, '🔐')
  assert.equal(got?.revision, 1)
  assert.deepEqual(got?.blocks, [para('a', 'Texte')])
  assert.equal(s.get('absent'), null)
})

test('update avec une révision périmée signale le conflit sans rien écraser', () => {
  const s = store()
  const p = s.create({ title: 'Un' })
  assert.equal(s.update(p.id, 1, { title: 'Deux' }).revision, 2)
  assert.throws(() => s.update(p.id, 1, { title: 'Trois' }), (e: unknown) => {
    assert.ok(e instanceof ConflictError)
    assert.equal(e.current.revision, 2)
    return true
  })
  assert.equal(s.get(p.id)?.title, 'Deux')
})

test('update partiel garde les champs non fournis et peut retirer une icône', () => {
  const s = store()
  const p = s.create({ title: 'Un', icon: '📄', blocks: [para('a', 'x')] })
  const u = s.update(p.id, 1, { icon: null, favorite: true })
  assert.equal(u.icon, null)
  assert.equal(u.favorite, true)
  assert.equal(u.title, 'Un')
  assert.equal(u.blocks.length, 1)
})

test('déplacer une page dans sa descendance est refusé', () => {
  const s = store()
  const a = s.create({ title: 'A' })
  const b = s.create({ title: 'B', parentId: a.id })
  const c = s.create({ title: 'C', parentId: b.id })
  assert.throws(() => s.move(a.id, c.id, 0), CycleError)
  assert.throws(() => s.move(a.id, a.id, 0), CycleError)
  assert.equal(s.get(a.id)?.parentId, null)
})

test('move place la page à la position demandée', () => {
  const s = store()
  const [a, b, c] = ['A', 'B', 'C'].map((title) => s.create({ title }))
  s.move(c!.id, null, 0)
  assert.deepEqual(ids(s.tree()), [c!.id, a!.id, b!.id])
})

test('trash retire toute la branche et restore la ramène', () => {
  const s = store()
  const a = s.create({ title: 'A' })
  const b = s.create({ title: 'B', parentId: a.id })
  const c = s.create({ title: 'C', parentId: b.id })
  const other = s.create({ title: 'Autre' })
  assert.deepEqual(s.trash(a.id).sort(), [a.id, b.id, c.id].sort())
  assert.deepEqual(ids(s.tree()), [other.id])
  assert.deepEqual(ids(s.trashed()), [a.id])
  s.restore(a.id)
  assert.equal(s.tree().length, 4)
  assert.equal(s.get(c.id)?.parentId, b.id)
})

test('restaurer une page dont le parent reste à la corbeille la place à la racine', () => {
  const s = store()
  const a = s.create({ title: 'A' })
  const b = s.create({ title: 'B', parentId: a.id })
  s.trash(b.id)
  s.trash(a.id)
  s.restore(b.id)
  assert.equal(s.get(b.id)?.parentId, null)
  assert.deepEqual(ids(s.tree()), [b.id])
})

test('restaurer un parent ne ramène pas une sous-page supprimée avant lui', () => {
  const s = store()
  const a = s.create({ title: 'A' })
  const b = s.create({ title: 'B', parentId: a.id })
  s.trash(b.id)
  s.trash(a.id)
  s.restore(a.id)
  assert.deepEqual(ids(s.tree()), [a.id])
  assert.deepEqual(ids(s.trashed()), [b.id])
})

test('purge supprime seulement ce qui a été jeté avant la date', () => {
  let now = 1000
  const s = new PageStore(openDb(':memory:'), undefined, () => now)
  const old = s.create({ title: 'Vieux' })
  const recent = s.create({ title: 'Récent' })
  s.trash(old.id)
  now = 5000
  s.trash(recent.id)
  assert.equal(s.purge(3000), 1)
  assert.deepEqual(ids(s.trashed()), [recent.id])
})

test('purger un parent ne supprime pas une sous-page restaurée ailleurs', () => {
  const s = store()
  const a = s.create({ title: 'A' })
  const b = s.create({ title: 'B', parentId: a.id })
  s.trash(b.id)
  s.trash(a.id)
  s.restore(b.id)
  s.purge(Number.MAX_SAFE_INTEGER)
  assert.deepEqual(ids(s.tree()), [b.id])
})

test('recents suit les ouvertures, la plus récente en premier', () => {
  let now = 1
  const s = new PageStore(openDb(':memory:'), undefined, () => now++)
  const a = s.create({ title: 'A' })
  const b = s.create({ title: 'B' })
  s.create({ title: 'Jamais ouverte' })
  s.markOpened(a.id)
  s.markOpened(b.id)
  s.markOpened(a.id)
  assert.deepEqual(ids(s.recents(10)), [a.id, b.id])
  assert.equal(s.recents(1).length, 1)
})

test('backlinks suit un lien, même après renommage, et disparaît avec lui', () => {
  const s = store()
  const target = s.create({ title: 'Cible' })
  const from = s.create({ title: 'Source', blocks: [linkTo(target.id)] })
  s.update(target.id, 1, { title: 'Renommée' })
  assert.deepEqual(ids(s.backlinks(target.id)), [from.id])
  s.update(from.id, 1, { blocks: [] })
  assert.deepEqual(s.backlinks(target.id), [])
})

test('une erreur dans onChange annule aussi l’écriture', () => {
  let fail = false
  const s = new PageStore(openDb(':memory:'), () => { if (fail) throw new Error('index') })
  const p = s.create({ title: 'Avant' })
  fail = true
  assert.throws(() => s.update(p.id, 1, { title: 'Après' }), /index/)
  assert.equal(s.get(p.id)?.title, 'Avant')
  assert.equal(s.get(p.id)?.revision, 1)
})

test('le texte est extrait des blocs imbriqués, des tableaux, du code et des liens', () => {
  const blocks: Block[] = [
    para('a', 'Parent', [para('b', 'Enfant')]),
    { id: 'c', type: 'codeBlock', content: [{ type: 'text', text: 'Get-ADUser\n-Filter *', styles: {} }] },
    { id: 'd', type: 'table', content: { type: 'tableContent', rows: [
      { cells: [[{ type: 'text', text: 'VLAN', styles: {} }], { type: 'tableCell', content: [{ type: 'text', text: '20', styles: {} }] }] },
    ] } },
    { id: 'e', type: 'paragraph', content: [{ type: 'link', href: 'https://x.test', content: [{ type: 'text', text: 'doc', styles: {} }] }, { type: 'pageLink', props: { pageId: 'p1' } }] },
    { id: 'f', type: 'divider' },
  ]
  assert.deepEqual(blockLines(blocks).map((l) => [l.blockId, l.text]), [
    ['a', 'Parent'], ['b', 'Enfant'], ['c', 'Get-ADUser -Filter *'], ['d', 'VLAN 20'], ['e', 'doc'],
  ])
  assert.equal(blocksToText(blocks), 'Parent\nEnfant\nGet-ADUser -Filter *\nVLAN 20\ndoc')
  assert.deepEqual(linkedPageIds(blocks), ['p1'])
})
