import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Block } from '../../shared/types.ts'
import { openDb } from '../../server/db.ts'
import { PageStore } from '../../server/pages.ts'
import { SearchIndex } from '../../server/search/index.ts'
import { distance } from '../../server/search/typo.ts'

const para = (text: string): Block => ({ id: 'a', type: 'paragraph', content: [{ type: 'text', text, styles: {} }] })

function setup(...titles: string[]) {
  const db = openDb(':memory:')
  const index = new SearchIndex(db)
  const pages = new PageStore(db, (id) => index.put(id))
  for (const title of titles) pages.create({ title })
  const near = (q: string, exact = false) => index.search(q, { exact }).near
  return { db, index, pages, near }
}

test('distance compte une inversion de lettres pour une seule erreur', () => {
  assert.equal(distance('powreshell', 'powershell', 2), 1)
  assert.equal(distance('vlan', 'vlan', 1), 0)
  assert.equal(distance('microsft', 'microsoft', 2), 1)
  assert.equal(distance('certifcta', 'certificat', 2), 2)
})

test('distance renvoie max + 1 dès que la limite est dépassée', () => {
  assert.equal(distance('serveur', 'proxmox', 2), 3)
  assert.equal(distance('a', 'abcdef', 2), 3)
})

for (const [typed, expected] of [['powreshell', 'powershell'], ['reunoin', 'reunion'], ['réunoin', 'reunion'], ['entar', 'entra'], ['MICROSFT', 'microsoft']] as const) {
  test(`« ${typed} » propose « ${expected} »`, () => {
    const s = setup('Guide PowerShell', 'Réunion du mardi', 'Microsoft Entra ID')
    const near = s.near(typed)
    assert.equal(near?.term, expected)
    assert.equal(near?.hits.length, 1)
  })
}

test('une erreur permise de 4 à 7 lettres, deux à partir de 8', () => {
  const s = setup('serveur', 'certificat')
  assert.equal(s.near('servuer')?.term, 'serveur')
  assert.equal(s.near('sevruer'), null)
  assert.equal(s.near('certifcta')?.term, 'certificat')
})

test('aucune correction sous 4 lettres, en casse exacte ou entre guillemets', () => {
  const s = setup('dns', 'PowerShell')
  assert.equal(s.near('dsn'), null)
  assert.equal(s.near('powreshell', true), null)
  assert.equal(s.near('"powreshell"'), null)
})

test('un seul mot fautif est corrigé parmi plusieurs', () => {
  const s = setup('Certificat du serveur', 'Certificat racine')
  assert.equal(s.near('certifciat serveur')?.term, 'certificat serveur')
  assert.deepEqual(s.near('certifciat serveur')?.hits.map((h) => h.title), ['Certificat du serveur'])
})

test('aucune proposition avec trois résultats ou plus, ni pour répéter les mêmes pages', () => {
  const s = setup('powershell 1', 'powershell 2', 'powershell 3', 'powershel')
  assert.equal(s.near('powershel'), null)
  const t = setup('PowerShell')
  assert.equal(t.near('powershel'), null)
})

test('à égalité, le mot le plus fréquent l’emporte', () => {
  const s = setup('carte', 'carte bleue', 'carne')
  assert.equal(s.near('carre')?.term, 'carte')
})

test('un mot ajouté devient corrigible aussitôt, un mot disparu ne masque pas les autres', () => {
  const s = setup('carte', 'carne')
  s.near('carre')
  const page = s.pages.create({ title: 'x', blocks: [para('proxmox')] })
  assert.equal(s.near('proxmxo')?.term, 'proxmox')
  s.pages.trash(page.id)
  assert.equal(s.near('proxmxo'), null)
  s.pages.trash(s.pages.tree().find((p) => p.title === 'carne')!.id)
  assert.equal(s.near('carre')?.term, 'carte')
})
