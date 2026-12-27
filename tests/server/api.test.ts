import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { buildApp } from '../../server/app.ts'

const PASSWORD = 'phrase de passe test'
const HOST = 'localhost:4310'

async function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'facteur-test-'))
  const clock = { now: 1_700_000_000_000 }
  const logs: string[] = []
  const logStream = new Writable({ write(chunk, _enc, done) { logs.push(String(chunk)); done() } })
  const app = await buildApp({ dataDir: dir, now: () => clock.now, logStream })
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

  let cookie = ''
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = {}) => {
    const res = await app.inject({
      method, url, ...(payload ? { payload } : {}),
      headers: { host: HOST, origin: `http://${HOST}`, ...(cookie ? { cookie } : {}), ...headers },
    })
    return { status: res.statusCode, body: res.body ? res.json() : null, headers: res.headers, setCookie: String(res.headers['set-cookie'] ?? '') }
  }
  const useCookie = (setCookie: string) => { cookie = setCookie.split(';')[0]! }
  const signUp = async () => { const r = await call('POST', '/api/setup', { password: PASSWORD }); useCookie(r.setCookie); return r }
  return { app, call, clock, logs, signUp, useCookie, clearCookie: () => { cookie = '' } }
}

test('sans session, toute l’API répond 401 sauf l’état de session', async (t) => {
  const s = await setup(t)
  for (const [method, url] of [['GET', '/api/home'], ['GET', '/api/search?q=a'], ['GET', '/api/trash'], ['GET', '/api/pages/x'], ['POST', '/api/pages'], ['POST', '/api/password'], ['GET', '/api/inconnu']] as const) {
    assert.equal((await s.call(method, url, method === 'POST' ? {} : undefined)).status, 401, url)
  }
  assert.deepEqual((await s.call('GET', '/api/session')).body, { configured: false, authenticated: false, canSetup: true })
})

test('le premier démarrage crée le mot de passe une seule fois', async (t) => {
  const s = await setup(t)
  assert.equal((await s.call('POST', '/api/setup', { password: 'trop court' })).status, 400)
  assert.equal((await s.signUp()).status, 200)
  assert.deepEqual((await s.call('GET', '/api/session')).body, { configured: true, authenticated: true, canSetup: false })
  assert.equal((await s.call('POST', '/api/setup', { password: 'un autre mot de passe' })).status, 409)
})

test('le mot de passe ne peut être créé que depuis le PC', async (t) => {
  const s = await setup(t)
  const remote = { host: 'pc.exemple.ts.net', origin: 'https://pc.exemple.ts.net' }
  assert.equal((await s.call('GET', '/api/session', undefined, remote)).body.canSetup, false)
  assert.equal((await s.call('POST', '/api/setup', { password: PASSWORD }, remote)).status, 403)
})

test('le témoin de session est protégé', async (t) => {
  const s = await setup(t)
  const { setCookie } = await s.signUp()
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /SameSite=Strict/)
  assert.doesNotMatch(setCookie, /Secure/)
  const remote = await s.call('POST', '/api/login', { password: PASSWORD }, { host: 'pc.exemple.ts.net', origin: 'https://pc.exemple.ts.net' })
  assert.match(remote.setCookie, /Secure/)
})

test('après cinq essais ratés, la connexion est bloquée quinze minutes', async (t) => {
  const s = await setup(t)
  await s.signUp()
  await s.call('POST', '/api/logout')
  s.clearCookie()
  for (let i = 0; i < 5; i++) assert.equal((await s.call('POST', '/api/login', { password: 'mauvais mot de passe' })).status, 401)
  assert.equal((await s.call('POST', '/api/login', { password: PASSWORD })).status, 429)
  s.clock.now += 15 * 60_000 + 1
  assert.equal((await s.call('POST', '/api/login', { password: PASSWORD })).status, 200)
})

test('des essais simultanés ne contournent pas la limite', async (t) => {
  const s = await setup(t)
  await s.signUp()
  const results = await Promise.all(Array.from({ length: 12 }, () => s.call('POST', '/api/login', { password: 'mauvais mot de passe' })))
  assert.equal(results.filter((r) => r.status === 401).length, 5)
})

test('se déconnecter et laisser expirer ferment la session', async (t) => {
  const s = await setup(t)
  await s.signUp()
  await s.call('POST', '/api/logout')
  assert.equal((await s.call('GET', '/api/home')).status, 401)
  s.useCookie((await s.call('POST', '/api/login', { password: PASSWORD })).setCookie)
  assert.equal((await s.call('GET', '/api/home')).status, 200)
  s.clock.now += 31 * 24 * 3600_000
  assert.equal((await s.call('GET', '/api/home')).status, 401)
})

test('changer le mot de passe ferme les autres sessions', async (t) => {
  const s = await setup(t)
  const other = (await s.signUp()).setCookie
  const mine = (await s.call('POST', '/api/login', { password: PASSWORD })).setCookie
  s.useCookie(mine)
  assert.equal((await s.call('POST', '/api/password', { current: 'mauvais mot de passe', next: 'nouvelle phrase longue' })).status, 403)
  assert.equal((await s.call('POST', '/api/password', { current: PASSWORD, next: 'nouvelle phrase longue' })).status, 200)
  assert.equal((await s.call('GET', '/api/home')).status, 200)
  s.useCookie(other)
  assert.equal((await s.call('GET', '/api/home')).status, 401)
})

test('origine étrangère ou absente refusée en écriture, hôte inconnu refusé partout', async (t) => {
  const s = await setup(t)
  await s.signUp()
  assert.equal((await s.call('POST', '/api/pages', {}, { origin: 'https://mechant.test' })).status, 403)
  assert.equal((await s.call('POST', '/api/pages', {}, { origin: '' })).status, 403)
  for (const host of ['mechant.test', 'localhost.mechant.test', 'ts.net.mechant.test', 'faux-ts.net']) {
    assert.equal((await s.call('GET', '/api/session', undefined, { host, origin: `http://${host}` })).status, 403, host)
  }
})

test('parcours d’une page : créer, déplacer, supprimer, restaurer', async (t) => {
  const s = await setup(t)
  await s.signUp()
  const a = (await s.call('POST', '/api/pages', { title: 'Admin' })).body
  const b = (await s.call('POST', '/api/pages', { title: 'VPN', parentId: a.id })).body
  s.app.services.pages.update(b.id, { blocks: [{ id: 'x', type: 'paragraph', content: 'tunnel' }] })
  const got = await s.call('GET', `/api/pages/${b.id}`)
  assert.deepEqual(got.body.path.map((p: { title: string }) => p.title), ['Admin'])
  assert.deepEqual(got.body.backlinks, [])
  const home = (await s.call('GET', '/api/home')).body
  assert.deepEqual(home.recents.map((p: { id: string }) => p.id), [b.id])
  assert.equal(home.tree.length, 2)
  assert.equal((await s.call('GET', '/api/search?q=tunn')).body.hits[0].pageId, b.id)
  assert.equal((await s.call('GET', '/api/search?q=Tunn&exact=true')).body.hits.length, 0)

  assert.equal((await s.call('POST', `/api/pages/${a.id}/move`, { parentId: b.id, position: 0 })).status, 400)
  assert.equal((await s.call('DELETE', `/api/pages/${a.id}`)).status, 200)
  assert.equal((await s.call('GET', `/api/pages/${b.id}`)).status, 404)
  assert.equal((await s.call('GET', '/api/trash')).body.length, 1)
  assert.equal((await s.call('POST', `/api/pages/${a.id}/restore`)).status, 200)
  assert.equal((await s.call('GET', `/api/pages/${b.id}`)).status, 200)
})

test('une entrée invalide donne 400 sans détail interne', async (t) => {
  const s = await setup(t)
  await s.signUp()
  const id = (await s.call('POST', '/api/pages', {})).body.id
  const { epoch } = (await s.call('GET', `/api/pages/${id}`)).body
  const valid = { epoch, update: 'AAA=', vector: 'AA==' }
  assert.equal((await s.call('POST', `/api/pages/${id}/sync`, valid)).status, 200)
  for (const payload of [{}, { ...valid, update: 1 }, { ...valid, update: 'é!' }, { ...valid, update: '/////w==' }, { ...valid, vector: '/////w==' }, { ...valid, blocks: [] }]) {
    const res = await s.call('POST', `/api/pages/${id}/sync`, payload)
    assert.equal(res.status, 400, JSON.stringify(payload))
    assert.deepEqual(Object.keys(res.body), ['error'])
  }
  assert.equal((await s.call('POST', `/api/pages/${id}/sync`, { ...valid, epoch: 'autre' })).status, 409)
  assert.equal((await s.call('POST', '/api/pages/absent/sync', valid)).status, 404)
  assert.equal((await s.call('POST', '/api/pages', { blocks: [{ type: 'p' }] })).status, 400)
  assert.equal((await s.call('POST', '/api/pages', { parentId: 'absent' })).status, 404)
})

test('les en-têtes de sécurité sont présents', async (t) => {
  const s = await setup(t)
  const { headers } = await s.call('GET', '/api/session')
  assert.match(String(headers['content-security-policy']), /default-src 'self'.*frame-ancestors 'none'/)
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.equal(headers['referrer-policy'], 'no-referrer')
  assert.equal(headers['cache-control'], 'no-store')
})

test('les journaux ne contiennent ni mot de passe, ni témoin, ni texte cherché', async (t) => {
  const s = await setup(t)
  const { setCookie } = await s.signUp()
  await s.call('GET', '/api/search?q=diagnosticprive')
  await s.call('POST', '/api/login', { password: 'essaisecret123' })
  const logs = s.logs.join('')
  assert.ok(logs.includes('/api/search'), 'les requêtes sont bien journalisées')
  for (const secret of [PASSWORD, 'essaisecret123', 'diagnosticprive', setCookie.split(/[=;]/)[1]!]) assert.ok(!logs.includes(secret), secret)
})
