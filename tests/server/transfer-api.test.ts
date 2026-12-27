import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildApp } from '../../server/app.ts'

const root = mkdtempSync(join(tmpdir(), 'facteur-transfer-api-'))
after(() => rmSync(root, { recursive: true, force: true }))
const HEADERS = { host: 'localhost:4310', origin: 'http://localhost:4310' }

test('export téléchargé puis réimporté par les routes; session exigée; fichier refusé en 400', async (t) => {
  const app = await buildApp({ dataDir: join(root, 'data') })
  t.after(() => app.close())
  for (const [method, url] of [['GET', '/api/export'], ['POST', '/api/import']] as const) {
    assert.equal((await app.inject({ method, url, headers: HEADERS })).statusCode, 401)
  }
  const setup = await app.inject({ method: 'POST', url: '/api/setup', headers: HEADERS, payload: { password: 'phrase de passe test' } })
  const headers = { ...HEADERS, cookie: String(setup.headers['set-cookie']).split(';')[0]! }
  app.services.pages.create({ title: 'Réseau' })

  const zip = await app.inject({ url: '/api/export', headers })
  assert.equal(zip.headers['content-type'], 'application/zip')
  assert.match(String(zip.headers['content-disposition']), /^attachment; filename="facteur-\d{4}-\d\d-\d\d\.zip"$/)

  const send = (payload: Buffer) => app.inject({ method: 'POST', url: '/api/import', headers: { ...headers, 'content-type': 'application/zip' }, payload })
  const [first, second] = await Promise.all([send(zip.rawPayload), send(zip.rawPayload)])
  assert.deepEqual([first.statusCode, second.statusCode].sort(), [200, 409], 'un seul import à la fois')
  const done = first.statusCode === 200 ? first : second
  assert.deepEqual(done.json(), { pages: 1, images: 0, skipped: [] })
  assert.equal(app.services.pages.tree().length, 3)
  assert.equal(app.services.index.search('reseau', { exact: false }).hits.length, 2)

  const bad = await send(Buffer.from('rien'))
  assert.equal(bad.statusCode, 400)
  assert.match(bad.json().error, /Rien n’a été importé/)
})
