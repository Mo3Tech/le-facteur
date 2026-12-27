import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { createSync } from '../../web/editor/sync.ts'
import type { Recovered } from '../../web/editor/sync.ts'

class Replaced extends Error {}

function setup(t: TestContext, { found = [] as Recovered[] } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const server = new Y.Doc()
  const doc = new Y.Doc()
  const text = doc.getText('t')
  const drafts: (Uint8Array | null)[] = []
  const wire = { fail: null as Error | null, calls: 0 }
  const send = async (update: Uint8Array, vector: Uint8Array) => {
    wire.calls++
    if (wire.fail) throw wire.fail
    Y.applyUpdate(server, update)
    return Y.encodeStateAsUpdate(server, vector)
  }
  const sync = createSync({ doc, send, drafts: { save: (u) => { drafts.push(u) }, recover: () => found }, channel: null, isReplaced: (e) => e instanceof Replaced, delayMs: 1000, retryMs: 5000 })
  const tick = async (ms: number) => { t.mock.timers.tick(ms); for (let i = 0; i < 10; i++) await Promise.resolve() }
  sync.open()
  return { server, doc, text, drafts, wire, sync, tick, saved: () => server.getText('t').toString() }
}

test('plusieurs frappes font un seul envoi, puis la copie locale est effacée', async (t) => {
  const s = setup(t)
  s.text.insert(0, 'A'); s.text.insert(1, 'B')
  assert.equal(s.sync.state().status, 'dirty')
  assert.ok(s.drafts.at(-1))
  await s.tick(1000)
  assert.deepEqual([s.wire.calls, s.saved(), s.sync.state().status, s.drafts.at(-1)], [1, 'AB', 'saved', null])
})

test('hors ligne : nouvelle tentative, sans perte ni doublon', async (t) => {
  const s = setup(t)
  s.wire.fail = new Error('réseau')
  s.text.insert(0, 'A')
  await s.tick(1000)
  assert.equal(s.sync.state().status, 'offline')
  s.text.insert(1, 'B')
  assert.ok(s.drafts.at(-1))
  s.wire.fail = null
  await s.tick(5000)
  assert.deepEqual([s.saved(), s.sync.state().status], ['AB', 'saved'])
})

test('une lecture ratée n’alerte pas, une lecture réussie fusionne', async (t) => {
  const s = setup(t)
  s.server.getText('t').insert(0, 'ailleurs')
  s.wire.fail = new Error('réseau')
  s.sync.pull(); await s.tick(0)
  assert.equal(s.sync.state().status, 'saved')
  s.wire.fail = null
  s.sync.pull(); await s.tick(0)
  assert.equal(s.text.toString(), 'ailleurs')
  assert.equal(s.drafts.filter(Boolean).length, 0, 'ce qui vient du serveur n’est pas à enregistrer')
})

test('un brouillon retrouvé n’est effacé qu’après confirmation du serveur', async (t) => {
  const lost = new Y.Doc()
  lost.getText('t').insert(0, 'retrouvé')
  let forgotten = 0
  const s = setup(t, { found: [{ update: Y.encodeStateAsUpdate(lost), forget: () => { forgotten++ } }] })
  s.wire.fail = new Error('réseau')
  await s.tick(0)
  assert.equal(forgotten, 0)
  s.wire.fail = null
  await s.tick(5000)
  assert.deepEqual([forgotten, s.saved()], [1, 'retrouvé'])
})

test('document remplacé : plus aucun envoi, la copie locale reste', async (t) => {
  const s = setup(t)
  s.wire.fail = new Replaced()
  s.text.insert(0, 'A')
  await s.tick(1000)
  assert.equal(s.sync.state().status, 'replaced')
  assert.ok(s.sync.hasUnsaved())
  s.text.insert(1, 'B')
  await s.tick(60_000)
  assert.equal(s.wire.calls, 1)
  assert.ok(s.drafts.at(-1))
})

test('fermer envoie aussitôt', async (t) => {
  const s = setup(t)
  s.text.insert(0, 'A')
  await s.sync.close()
  assert.equal(s.saved(), 'A')
})

test('fermer hors ligne garde la copie locale', async (t) => {
  const s = setup(t)
  s.wire.fail = new Error('réseau')
  s.text.insert(0, 'A')
  await s.sync.close()
  assert.ok(s.drafts.at(-1))
})
