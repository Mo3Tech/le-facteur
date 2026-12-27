import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Backups, restoreBackup } from '../../server/backup.ts'
import { openDb } from '../../server/db.ts'
import { PageStore } from '../../server/pages.ts'
import { SearchIndex } from '../../server/search/index.ts'

const DAY = 24 * 3600_000

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'facteur-test-'))
  const dataDir = join(root, 'data')
  const target = join(root, 'copies')
  mkdirSync(join(dataDir, 'files'), { recursive: true })
  const db = openDb(join(dataDir, 'facteur.db'))
  const index = new SearchIndex(db)
  const pages = new PageStore(db, (id) => index.put(id))
  const clock = { now: new Date(2026, 0, 1, 12).getTime() }
  const backups = new Backups({ db, dataDir, target, keep: 14, now: () => clock.now })
  let open = true
  const close = () => { if (open) db.close(); open = false }
  t.after(() => { close(); rmSync(root, { recursive: true, force: true }) })
  const databases = () => readdirSync(target).filter((f) => f.endsWith('.db')).sort()
  return { root, dataDir, target, pages, clock, backups, databases, close }
}

test('une sauvegarde prise pendant des écritures se restaure à l’identique', async (t) => {
  const s = setup(t)
  writeFileSync(join(s.dataDir, 'files', 'image.png'), 'pixels')
  for (let i = 0; i < 300; i++) s.pages.create({ title: `Page ${i}` })
  const running = s.backups.run()
  s.pages.create({ title: 'Pendant' })
  const file = await running
  s.pages.create({ title: 'Après' })
  s.close()

  const previous = await restoreBackup(file, s.dataDir)
  assert.equal(readFileSync(join(s.dataDir, 'files', 'image.png'), 'utf8'), 'pixels')
  const db = openDb(join(s.dataDir, 'facteur.db'))
  try {
    const titles = new PageStore(db).tree().map((p) => p.title)
    assert.ok(titles.length >= 300 && !titles.includes('Après'))
    assert.equal(new SearchIndex(db).search('"page 299"', { exact: false }).hits[0]?.title, 'Page 299')
  } finally { db.close() }
  assert.ok(existsSync(join(previous!, 'facteur.db')), 'les données remplacées sont gardées à côté')
})

test('quatorze copies sont gardées, la plus ancienne part', async (t) => {
  const s = setup(t)
  for (let i = 0; i < 15; i++) { await s.backups.run(); s.clock.now += DAY }
  assert.equal(s.databases().length, 14)
  assert.equal(s.databases()[0], 'facteur-2026-01-02.db')
  assert.equal(s.databases().at(-1), 'facteur-2026-01-15.db')
})

test('une seule copie par jour, sauf demande explicite qui la remplace', async (t) => {
  const s = setup(t)
  assert.equal(await s.backups.runIfDue(), true)
  assert.equal(await s.backups.runIfDue(), false)
  await s.backups.run()
  assert.equal(s.databases().length, 1)
  s.clock.now += DAY
  assert.equal(await s.backups.runIfDue(), true)
  assert.equal(s.databases().length, 2)
})

test('l’état donne la dernière copie complète et la dernière erreur', async (t) => {
  const s = setup(t)
  assert.deepEqual(s.backups.status(), { folder: s.target, last: null, count: 0, error: null })
  mkdirSync(s.target, { recursive: true })
  writeFileSync(join(s.target, 'facteur-2026-01-01.db.partiel'), 'incomplet')
  writeFileSync(join(s.target, 'notes.txt'), 'à quelqu’un d’autre')
  assert.equal(s.backups.status().last, null)
  await s.backups.run()
  assert.equal(s.backups.status().last, '2026-01-01')
  assert.ok(existsSync(join(s.target, 'notes.txt')))
  assert.ok(!existsSync(join(s.target, 'facteur-2026-01-01.db.partiel')))
})

test('un dossier impossible est signalé, sans copie fantôme', async (t) => {
  const s = setup(t)
  writeFileSync(s.target, 'un fichier à la place du dossier')
  await assert.rejects(s.backups.run())
  assert.ok(s.backups.status().error)
  assert.equal(s.backups.status().last, null)
})

test('restaurer un fichier qui n’est pas une base valide ne touche à rien', async (t) => {
  const s = setup(t)
  s.pages.create({ title: 'Intacte' })
  s.close()
  const fake = join(s.root, 'faux.db')
  writeFileSync(fake, 'pas une base de données, mais assez long pour en avoir l’air'.repeat(20))
  await assert.rejects(restoreBackup(fake, s.dataDir))
  const db = openDb(join(s.dataDir, 'facteur.db'))
  try { assert.equal(new PageStore(db).tree()[0]?.title, 'Intacte') } finally { db.close() }
})
