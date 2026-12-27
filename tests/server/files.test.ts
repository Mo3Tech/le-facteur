import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildApp } from '../../server/app.ts'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)])
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'), Buffer.alloc(20)])

async function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'facteur-test-'))
  const app = await buildApp({ dataDir: dir })
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })
  const headers = { host: 'localhost', origin: 'http://localhost' }
  const setupRes = await app.inject({ method: 'POST', url: '/api/setup', headers, payload: { password: 'phrase de passe test' } })
  const cookie = String(setupRes.headers['set-cookie']).split(';')[0]!
  const upload = (payload: Buffer) => app.inject({ method: 'POST', url: '/api/files', headers: { ...headers, cookie, 'content-type': 'application/octet-stream' }, payload })
  const get = (url: string, withCookie = true) => app.inject({ url, headers: withCookie ? { ...headers, cookie } : headers })
  return { dir, upload, get }
}

for (const [name, data, type] of [['PNG', PNG, 'image/png'], ['JPEG', JPEG, 'image/jpeg'], ['WebP', WEBP, 'image/webp']] as const) {
  test(`une image ${name} est gardée intacte`, async (t) => {
    const s = await setup(t)
    const res = await s.upload(data)
    assert.equal(res.statusCode, 200)
    const got = await s.get(res.json().url)
    assert.equal(got.headers['content-type'], type)
    assert.equal(got.headers['x-content-type-options'], 'nosniff')
    assert.match(String(got.headers['cache-control']), /private.*immutable/)
    assert.deepEqual(got.rawPayload, data)
  })
}

test('SVG, HTML et fichier vide sont refusés, quel que soit leur nom', async (t) => {
  const s = await setup(t)
  for (const data of ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', '<!doctype html><script>1</script>', '']) {
    assert.equal((await s.upload(Buffer.from(data))).statusCode, 415)
  }
  assert.deepEqual(readdirSync(join(s.dir, 'files')), [])
})

test('plus de 50 Mo : refusé', async (t) => {
  const s = await setup(t)
  assert.equal((await s.upload(Buffer.concat([PNG, Buffer.alloc(50 * 1024 * 1024)]))).statusCode, 413)
})

test('une image exige une session; un chemin piégé ou absent donne 404', async (t) => {
  const s = await setup(t)
  const { url } = (await s.upload(PNG)).json()
  assert.equal((await s.get(url, false)).statusCode, 401)
  for (const id of ['..%2Ffacteur.db', '..%5Cfacteur.db', 'facteur.db', '00000000-0000-4000-8000-000000000000.png', 'CON']) {
    assert.equal((await s.get(`/api/files/${id}`)).statusCode, 404, id)
  }
})
