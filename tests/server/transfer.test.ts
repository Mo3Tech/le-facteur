import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import yazl from 'yazl'
import type { Block } from '../../shared/types.ts'
import { blocksToText, linkedPageIds } from '../../shared/blocks.ts'
import { openDb } from '../../server/db.ts'
import { FileStore } from '../../server/files.ts'
import { PageStore } from '../../server/pages.ts'
import { exportAll } from '../../server/transfer/export.ts'
import { ImportError, importZip } from '../../server/transfer/import.ts'

const root = mkdtempSync(join(tmpdir(), 'facteur-transfer-'))
after(() => rmSync(root, { recursive: true, force: true }))

const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('contenu')])
const HASH = 'a'.repeat(32)
const HASH2 = 'b'.repeat(32)
let n = 0

function wiki() {
  const db = openDb(':memory:')
  const files = new FileStore(join(root, `w${n++}`))
  return { db, files, pages: new PageStore(db, () => {}, () => Date.parse('2026-12-26T12:00:00')) }
}
type Wiki = ReturnType<typeof wiki>

function pack(entries: Record<string, string | Buffer>): Promise<Buffer> {
  const zip = new yazl.ZipFile()
  for (const [name, data] of Object.entries(entries)) zip.addBuffer(Buffer.from(data as string), name)
  zip.end()
  return buffer(zip.outputStream)
}

function onDisk(data: Buffer): string {
  const path = join(root, `z${n++}.zip`)
  writeFileSync(path, data)
  return path
}
const load = async (w: Wiki, entries: Record<string, string | Buffer>, limits = {}) => importZip(w, onDisk(await pack(entries)), limits, Date.parse('2026-12-26T12:00:00'))

/** Arbre lisible : titre et enfants, sans la page « Import du… ». */
function outline(w: Wiki, parentId: string | null = null): unknown[] {
  return w.pages.tree().filter((p) => p.parentId === parentId).map((p) => {
    const below = outline(w, p.id)
    return below.length ? { [p.title]: below } : p.title
  })
}
const imported = (w: Wiki) => outline(w, w.pages.tree().find((p) => p.title.startsWith('Import du'))!.id)
const byTitle = (w: Wiki, title: string) => w.pages.get(w.pages.tree().find((p) => p.title === title)!.id)!
const text = (t: string) => ({ type: 'text', text: t, styles: {} })
const block = (id: string, type: string, content: unknown, props = {}, children: Block[] = []): Block => ({ id, type, props, content, children })

test('exporter puis importer redonne hiérarchie, titres, texte, images et liens', async () => {
  const from = wiki()
  const image = await from.files.save(PNG)
  const servers = from.pages.create({ title: 'Serveurs : étape 1/2 *beta*' })
  const twinA = from.pages.create({ title: 'Notes', parentId: servers.id })
  from.pages.create({ title: 'notes', parentId: servers.id, blocks: [block('z', 'paragraph', [text('jumelle')])] })
  const deep = from.pages.create({ title: 'CON', parentId: twinA.id })
  from.pages.create({ title: '' })
  from.pages.update(deep.id, { blocks: [
    block('a', 'paragraph', [text('Voir '), { type: 'pageLink', props: { pageId: servers.id } }, text(' [ici]')]),
    block('b', 'image', undefined, { url: image.url, name: 'schéma' }),
    block('c', 'checkListItem', [text('fait')], { checked: true }),
    block('d', 'codeBlock', [text('ls -la')], { language: 'bash' }),
  ] })

  const to = wiki()
  const report = await importZip(to, onDisk(await buffer(exportAll(from))))
  assert.deepEqual(report, { pages: 5, images: 1, skipped: [] })
  assert.deepEqual(imported(to), [{ 'Serveurs : étape 1/2 *beta*': [{ Notes: ['CON'] }, 'notes'] }, 'Sans titre'])
  const page = byTitle(to, 'CON')
  assert.deepEqual(linkedPageIds(page.blocks), [byTitle(to, 'Serveurs : étape 1/2 *beta*').id])
  assert.equal(blocksToText(page.blocks), 'Voir [ici]\nfait\nls -la')
  assert.deepEqual(page.blocks.map((b) => b.type), ['paragraph', 'image', 'checkListItem', 'codeBlock'])
  const id = String(page.blocks[1]!.props!.url).replace('/api/files/', '')
  assert.deepEqual((await to.files.read(id))?.data, PNG)
})

test('export Notion : identifiants retirés, sous-pages, liens relatifs et liens notion.so', async () => {
  const w = wiki()
  const report = await load(w, {
    [`Export-123/Réseau ${HASH}.md`]: `# Réseau\n\n[Pare-feu](R%C3%A9seau%20${HASH}/Pare-feu%20${HASH2}.md) et [web](https://exemple.ca)\n`,
    [`Export-123/Réseau ${HASH}/Pare-feu ${HASH2}.md`]: `# Pare-feu\n\n[parent](https://www.notion.so/Reseau-${HASH}?pvs=21)\n\n![](capture.png)\n`,
    [`Export-123/Réseau ${HASH}/capture.png`]: PNG,
  })
  assert.deepEqual(report, { pages: 2, images: 1, skipped: [] })
  assert.deepEqual(imported(w), [{ Réseau: ['Pare-feu'] }])
  const network = byTitle(w, 'Réseau')
  const firewall = byTitle(w, 'Pare-feu')
  assert.deepEqual(linkedPageIds(network.blocks), [firewall.id])
  assert.match(JSON.stringify(network.blocks), /https:\/\/exemple\.ca/)
  assert.deepEqual(linkedPageIds(firewall.blocks), [network.id])
})

test('dossier sans identifiant, accents décomposés et dossier sans page', async () => {
  const w = wiki()
  await load(w, {
    [`Réunion ${HASH}.md`.normalize('NFD')]: '# Réunion\n',
    ['Réunion/Compte rendu.md'.normalize('NFC')]: 'Sans titre dans le texte',
    'Base/Fiche.md': '# Fiche\n',
  })
  assert.deepEqual(imported(w), [{ Réunion: ['Compte rendu'] }, { Base: ['Fiche'] }])
})

test('deux pages de même titre restent distinctes', async () => {
  const w = wiki()
  await load(w, { [`Notes ${HASH}.md`]: '# Notes\n\nun', [`Notes ${HASH2}.md`]: '# Notes\n\ndeux', [`Notes ${HASH2}/Enfant.md`]: '# Enfant' })
  assert.deepEqual(imported(w), ['Notes', { Notes: ['Enfant'] }])
})

test('ce qui n’est pas repris est listé, et un lien mort devient du texte', async () => {
  const w = wiki()
  const { pages, skipped } = await load(w, {
    'A.md': '# A\n\n[facture](facture.pdf) [absente](B.md) ![](faux.png)\n',
    'facture.pdf': '%PDF', 'Base.csv': 'a,b', 'faux.png': 'pas une image', 'seule.png': PNG,
  })
  assert.equal(pages, 1)
  assert.deepEqual(skipped.map((s) => s.path).sort(), ['Base.csv', 'facture.pdf', 'faux.png', 'seule.png'])
  const { blocks } = byTitle(w, 'A')
  assert.match(blocksToText(blocks), /facture.*absente/)
  assert.doesNotMatch(JSON.stringify(blocks), /"href"/)
})

test('un ZIP dans le ZIP est lu, sur un seul niveau', async () => {
  const w = wiki()
  const inner = await pack({ 'Dedans.md': '# Dedans', 'encore.zip': await pack({ 'Trop loin.md': '# Trop loin' }) })
  const { skipped } = await load(w, { 'Part-1.zip': inner })
  assert.deepEqual(imported(w), ['Dedans'])
  assert.deepEqual(skipped.map((s) => s.path), ['encore.zip'])
})

test('un chemin qui sort du dossier fait refuser le fichier', async () => {
  for (const evil of ['../x.md', '/abs.md']) {
    const w = wiki()
    const safe = 'q'.repeat(evil.length - 3) + '.md'
    const data = Buffer.from((await pack({ [safe]: '# x', 'Bon.md': '# Bon' })).toString('latin1').replaceAll(safe, evil), 'latin1')
    await assert.rejects(importZip(w, onDisk(data)), ImportError)
    assert.deepEqual(w.pages.tree(), [])
  }
})

test('limites dépassées, fichier abîmé ou sans page : rien ne reste', async () => {
  const entries = { 'A.md': '# A\n\n![](i.png)', 'i.png': PNG, 'B.md': '# B' }
  for (const limits of [{ maxEntries: 2 }, { maxBytes: 20 }]) {
    const w = wiki()
    await assert.rejects(load(w, entries, limits), ImportError)
    assert.deepEqual([w.pages.tree(), readdirSync(w.files.folder)], [[], []])
  }
  const w = wiki()
  await assert.rejects(importZip(w, onDisk(Buffer.from('pas un zip'))), ImportError)
  await assert.rejects(load(w, { 'a.csv': 'x' }), /Aucune page/)
  const failing = { ...w, pages: Object.assign(Object.create(w.pages) as PageStore, { create: () => { throw new Error('disque plein') } }) }
  await assert.rejects(load(failing, entries), /disque plein/)
  assert.deepEqual([w.pages.tree(), readdirSync(w.files.folder)], [[], []])
})

test('importer ne modifie aucune page existante', async () => {
  const w = wiki()
  const kept = w.pages.create({ title: 'A', blocks: [block('a', 'paragraph', [text('à moi')])] })
  const before = w.pages.get(kept.id)
  await load(w, { 'A.md': '# A\n\nautre' })
  assert.deepEqual(w.pages.get(kept.id), before)
  assert.deepEqual(outline(w), ['A', { 'Import du 2026-12-26': ['A'] }])
})
