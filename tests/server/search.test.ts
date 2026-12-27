import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Block } from '../../shared/types.ts'
import { openDb } from '../../server/db.ts'
import { PageStore } from '../../server/pages.ts'
import { SearchIndex } from '../../server/search/index.ts'
import { parseQuery } from '../../server/search/query.ts'

const para = (id: string, text: string): Block => ({ id, type: 'paragraph', content: [{ type: 'text', text, styles: {} }] })

function setup() {
  const db = openDb(':memory:')
  const index = new SearchIndex(db)
  let now = 1
  const pages = new PageStore(db, (id) => index.put(id), () => now++)
  const add = (title: string, ...lines: string[]) =>
    pages.create({ title, blocks: lines.map((line, i) => para(`b${i}`, line)) })
  const titles = (q: string, exact = false) => index.search(q, { exact }).hits.map((h) => h.title)
  return { db, index, pages, add, titles }
}

const ADUSER = 'PowerShell : Get-ADUser -Filter'
const BASE = 'le powershell de base'
const MEETING = 'Réunion réseau du mardi'
const VLAN = 'Règle pare-feu VLAN 20'
const PATH = 'Chemin C:\\Temp\\$env'

const CASES: [query: string, exact: boolean, expected: string[]][] = [
  ['p', false, [ADUSER, BASE, VLAN]],
  ['po', false, [ADUSER, BASE]],
  ['ADUs', false, [ADUSER]],
  ['reunion', false, [MEETING]],
  ['reunion', true, []],
  ['Ré', true, [MEETING]],
  ['Re', true, []],
  ['PowerSh', true, [ADUSER]],
  ['powersh', true, [BASE]],
  ['mardi réseau', false, [MEETING]],
  ['mardi du', false, [MEETING]],
  ['"réseau du"', false, [MEETING]],
  ['"du réseau"', false, []],
  ['“réseau du”', false, [MEETING]],
  ['"réseau d', false, [MEETING]],
  ['-Filter', false, [ADUSER]],
  ['20', false, [VLAN]],
  ['C:', false, [PATH]],
  ['C:\\Temp\\$', true, [PATH]],
  ['chemin $e', false, [PATH]],
  ['réseau absent', false, []],
]

for (const [query, exact, expected] of CASES) {
  test(`« ${query} »${exact ? ' (Aa)' : ''} trouve ${expected.length} page(s)`, () => {
    const s = setup()
    for (const title of [ADUSER, BASE, MEETING, VLAN, PATH]) s.add(title)
    assert.deepEqual(s.titles(query, exact).sort(), [...expected].sort())
  })
}

test('aucune requête bizarre ne provoque d’erreur', () => {
  const s = setup()
  s.add('Titre', 'contenu')
  const odd = ['', '   ', '"', '""', '***', '*', 'AND', 'NOT OR', '(', 'title:', '^a', '-', '\u0000', '🔐', 'x'.repeat(2000), 'a '.repeat(500), "l'", '\ud83d']
  for (const q of odd) for (const exact of [true, false]) {
    assert.doesNotThrow(() => s.index.search(q, { exact }), JSON.stringify(q.slice(0, 20)))
  }
})

test('les formes composée et décomposée d’un accent se valent', () => {
  for (const exact of [true, false]) {
    const s = setup()
    s.add('Réunion'.normalize('NFD'))
    s.add('Réunion'.normalize('NFC'))
    assert.equal(s.titles('Réunion'.normalize('NFC'), exact).length, 2)
    assert.equal(s.titles('Réunion'.normalize('NFD'), exact).length, 2)
  }
})

test('l’apostrophe d’iPhone et l’espace insécable valent leur forme simple', () => {
  const s = setup()
  s.add('A', 'L’accès\u00a0distant')
  assert.deepEqual(s.titles("l'accès distant"), ['A'])
  assert.deepEqual(s.titles('"L’accès distant"', true), ['A'])
})

test('deux mots placés dans des blocs différents sont trouvés ensemble', () => {
  const s = setup()
  s.add('A', 'le certificat', 'du serveur')
  assert.deepEqual(s.titles('serveur certificat'), ['A'])
})

test('ordre : titre exact, début du titre, dans le titre, puis contenu', () => {
  const s = setup()
  s.add('Titre exact plus tard', 'x')
  s.add('Notes', 'vpn vpn vpn')
  s.add('Mon VPN maison')
  s.add('VPN du bureau')
  s.add('VPN')
  assert.deepEqual(s.titles('vpn'), ['VPN', 'VPN du bureau', 'Mon VPN maison', 'Notes'])
  assert.deepEqual(s.titles('vp'), ['VPN', 'VPN du bureau', 'Mon VPN maison', 'Notes'])
})

test('l’index suit les modifications, la corbeille et la restauration', () => {
  const s = setup()
  const parent = s.add('Parent')
  const child = s.pages.create({ parentId: parent.id, title: 'Enfant', blocks: [para('a', 'proxmox')] })
  assert.deepEqual(s.titles('proxmox'), ['Enfant'])
  s.pages.update(child.id, 1, { blocks: [para('a', 'vmware')] })
  assert.deepEqual(s.titles('proxmox'), [])
  assert.deepEqual(s.titles('vmware'), ['Enfant'])
  s.pages.trash(parent.id)
  assert.deepEqual(s.titles('vmware'), [])
  s.pages.restore(parent.id)
  assert.deepEqual(s.titles('vmware'), ['Enfant'])
})

test('un résultat donne le chemin, le bon bloc et un extrait surligné', () => {
  const s = setup()
  const parent = s.add('Admin')
  s.pages.create({ parentId: parent.id, title: 'Outils', blocks: [para('a', 'Rien ici'), para('b', 'Ouvrir PowerShell en administrateur')] })
  const [hit] = s.index.search('powersh', { exact: false }).hits
  assert.deepEqual(hit?.path, ['Admin'])
  assert.equal(hit?.blockId, 'b')
  assert.deepEqual(hit?.snippet, [
    { text: 'Ouvrir ', match: false }, { text: 'PowerSh', match: true }, { text: 'ell en administrateur', match: false },
  ])
})

test('le surlignage reste aligné après des caractères accentués ou des émojis', () => {
  const s = setup()
  s.add('A', 'é'.normalize('NFD') + '🔐 œuvre RÉSEAU')
  const [hit] = s.index.search('reseau', { exact: false }).hits
  assert.deepEqual(hit?.snippet.filter((p) => p.match).map((p) => p.text), ['RÉSEAU'])
})

test('un extrait long est raccourci autour du mot trouvé', () => {
  const s = setup()
  s.add('A', `${'avant '.repeat(100)}cible${' après'.repeat(100)}`)
  const text = s.index.search('cible', { exact: false }).hits[0]!.snippet.map((p) => p.text).join('')
  assert.ok(text.includes('cible') && text.length <= 170, `${text.length} caractères`)
  assert.ok(text.startsWith('…') && text.endsWith('…'))
})

test('un résultat trouvé par son titre seulement n’a pas de bloc', () => {
  const s = setup()
  s.add('Proxmox', 'Première ligne')
  const [hit] = s.index.search('proxmox', { exact: false }).hits
  assert.equal(hit?.blockId, null)
  assert.deepEqual(hit?.snippet, [{ text: 'Première ligne', match: false }])
})

test('rebuild redonne les mêmes résultats', () => {
  const s = setup()
  for (const title of [ADUSER, BASE, MEETING]) s.add(title, 'contenu commun')
  const before = s.index.search('commun', { exact: false }).hits
  s.index.rebuild()
  assert.deepEqual(s.index.search('commun', { exact: false }).hits, before)
  assert.equal(before.length, 3)
})

test('limit borne le nombre de résultats', () => {
  const s = setup()
  for (let i = 0; i < 40; i++) s.add(`Page ${i}`, 'commun')
  assert.equal(s.titles('commun').length, 30)
  assert.equal(s.index.search('commun', { exact: false, limit: 5 }).hits.length, 5)
})

test('parseQuery sépare mots et expressions', () => {
  assert.deepEqual(parseQuery('vpn "pare-feu  du" -x'), [
    { text: 'vpn', phrase: false }, { text: 'pare-feu du', phrase: true }, { text: '-x', phrase: false },
  ])
})

test('à titre égal, la page qui parle le plus du sujet passe devant, puis la plus récente', () => {
  const s = setup()
  s.add('Dense', 'vpn vpn vpn')
  s.add('Ancienne', 'vpn et autre chose')
  s.add('Récente', 'vpn et autre chose')
  assert.deepEqual(s.titles('vpn'), ['Dense', 'Récente', 'Ancienne'])
})

test('avec un terme très répandu, les titres passent toujours devant et chaque page ne sort qu’une fois', () => {
  const s = setup()
  s.add('Commun')
  s.add('Le mot commun')
  s.add('COMMUN en majuscules')
  for (let i = 0; i < 400; i++) s.add(`Page ${i}`, 'commun')
  const { hits } = s.index.search('commun', { exact: false, limit: 500 })
  assert.deepEqual(hits.slice(0, 4).map((h) => h.title), ['Commun', 'COMMUN en majuscules', 'Le mot commun', 'Page 399'])
  assert.equal(new Set(hits.map((h) => h.pageId)).size, 403)
  assert.equal(hits.length, 403)
  assert.equal(s.index.search('commun', { exact: true, limit: 500 }).hits.length, 401)
})
