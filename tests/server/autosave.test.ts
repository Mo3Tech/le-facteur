import { mock, test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { PagePatch } from '../../shared/types.ts'
import { createAutosave } from '../../web/editor/useAutosave.ts'
import type { Draft } from '../../web/editor/useAutosave.ts'

class Conflict extends Error {}

function setup(t: TestContext, stored: Draft | null = null) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls: { patch: PagePatch; revision: number; ok: (revision: number) => void; fail: (error: Error) => void }[] = []
  const store = { draft: stored }
  const storage = {
    get: () => store.draft,
    set: (draft: Draft | null) => { store.draft = structuredClone(draft) },
  }
  const save = (patch: PagePatch, revision: number) => new Promise<{ revision: number }>((resolve, reject) => {
    calls.push({ patch, revision, ok: (next) => resolve({ revision: next }), fail: reject })
  })
  const autosave = createAutosave({ revision: 1, save, storage, delayMs: 1000, retryMs: 5000, isConflict: (e) => e instanceof Conflict })
  const settle = () => new Promise<void>((done) => setImmediate(done))
  return { autosave, calls, store, settle, tick: (ms: number) => t.mock.timers.tick(ms) }
}

test('une seule écriture, une seconde après la dernière frappe', (t) => {
  const { autosave, calls, tick } = setup(t)
  autosave.change({ title: 'V' })
  tick(900)
  autosave.change({ title: 'VPN' })
  tick(999)
  assert.equal(calls.length, 0)
  assert.equal(autosave.state().status, 'dirty')
  tick(1)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0]!.patch, { title: 'VPN' })
  assert.equal(calls[0]!.revision, 1)
  assert.equal(autosave.state().status, 'saving')
})

test('une frappe pendant l’envoi part ensuite, jamais en même temps', async (t) => {
  const { autosave, calls, store, settle, tick } = setup(t)
  autosave.change({ title: 'A', favorite: true })
  tick(1000)
  autosave.change({ title: 'AB' })
  tick(5000)
  assert.equal(calls.length, 1)
  assert.deepEqual(store.draft?.patch, { title: 'AB', favorite: true })
  calls[0]!.ok(2)
  await settle()
  assert.equal(autosave.state().status, 'dirty')
  assert.deepEqual(store.draft, { patch: { title: 'AB' }, revision: 2 })
  tick(1000)
  assert.equal(calls.length, 2)
  assert.deepEqual([calls[1]!.patch, calls[1]!.revision], [{ title: 'AB' }, 2])
  calls[1]!.ok(3)
  await settle()
  assert.equal(autosave.state().status, 'saved')
  assert.equal(store.draft, null)
})

test('en échec : brouillon gardé, nouvelle tentative avec tout le texte', async (t) => {
  const { autosave, calls, store, settle, tick } = setup(t)
  autosave.change({ title: 'A' })
  tick(1000)
  calls[0]!.fail(new Error('coupure'))
  await settle()
  assert.equal(autosave.state().status, 'offline')
  assert.deepEqual(store.draft?.patch, { title: 'A' })
  autosave.change({ favorite: true })
  tick(5000)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1]!.patch, { title: 'A', favorite: true })
  calls[1]!.ok(2)
  await settle()
  assert.equal(autosave.state().status, 'saved')
})

test('un brouillon trouvé à l’ouverture est proposé, puis repris ou écarté', (t) => {
  const draft: Draft = { patch: { title: 'Retrouvé' }, revision: 1 }
  const { autosave, calls, store, tick } = setup(t, draft)
  assert.deepEqual(autosave.state().draft, draft)
  tick(10_000)
  assert.equal(calls.length, 0, 'rien n’est envoyé sans accord')
  autosave.resumeDraft()
  assert.equal(autosave.state().draft, null)
  tick(1000)
  assert.deepEqual(calls[0]!.patch, { title: 'Retrouvé' })
  assert.deepEqual(store.draft?.patch, { title: 'Retrouvé' })

  t.mock.timers.reset()
  const other = setup(t, draft)
  other.autosave.dropDraft()
  assert.equal(other.store.draft, null)
  assert.equal(other.autosave.state().draft, null)
})

test('un brouillon repris garde sa révision : le serveur peut signaler le conflit', (t) => {
  const { autosave, calls, tick } = setup(t, { patch: { title: 'Ancien' }, revision: 0 })
  autosave.resumeDraft()
  tick(1000)
  assert.equal(calls[0]!.revision, 0)
})

test('conflit : tout s’arrête, le texte reste, y compris ce qui est tapé ensuite', async (t) => {
  const { autosave, calls, store, settle, tick } = setup(t)
  autosave.change({ title: 'Le mien' })
  tick(1000)
  autosave.change({ favorite: true })
  calls[0]!.fail(new Conflict())
  await settle()
  assert.equal(autosave.state().status, 'conflict')
  assert.ok(autosave.state().error instanceof Conflict)
  autosave.change({ icon: '🔐' })
  tick(60_000)
  assert.equal(calls.length, 1)
  assert.deepEqual(store.draft?.patch, { title: 'Le mien', favorite: true, icon: '🔐' })
  assert.deepEqual(autosave.unsaved(), store.draft?.patch)

  autosave.keepMine(7)
  assert.equal(calls.length, 2)
  assert.equal(calls[1]!.revision, 7)
  assert.deepEqual(calls[1]!.patch, { title: 'Le mien', favorite: true, icon: '🔐' })
})

test('quitter la page envoie tout de suite, et close() attend la fin', async (t) => {
  const { autosave, calls, store, settle, tick } = setup(t)
  autosave.change({ title: 'A' })
  let closed = false
  void autosave.close().then(() => { closed = true })
  assert.equal(calls.length, 1)
  await settle()
  assert.equal(closed, false)
  calls[0]!.fail(new Error('coupure'))
  await settle()
  assert.equal(closed, true)
  assert.deepEqual(store.draft?.patch, { title: 'A' })
  tick(60_000)
  assert.equal(calls.length, 1, 'aucune tentative après la fermeture')
})

test('fermer pendant un envoi enregistre aussi la dernière frappe', async (t) => {
  const { autosave, calls, store, settle, tick } = setup(t)
  autosave.change({ title: 'A' })
  tick(1000)
  autosave.change({ title: 'AB' })
  const closing = autosave.close()
  calls[0]!.ok(2)
  await settle()
  assert.deepEqual(calls[1]?.patch, { title: 'AB' })
  calls[1]!.ok(3)
  await closing
  assert.equal(store.draft, null)
})

test('les abonnés sont prévenus à chaque changement d’état', (t) => {
  const { autosave, tick } = setup(t)
  const listener = mock.fn()
  const stop = autosave.subscribe(listener)
  autosave.change({ title: 'A' })
  tick(1000)
  assert.equal(listener.mock.callCount(), 2)
  stop()
})
