/** Captures d'écran sur des données fictives. Utilisation : node scripts/shots.ts <dossier> <chemin> [largeurs] */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { buildApp } from '../server/app.ts'
import type { Block } from '../shared/types.ts'

const [folder = 'shots', path = '', widths = '390,768,1280,1920'] = process.argv.slice(2)
const text = (t: string) => [{ type: 'text', text: t, styles: {} }]
const block = (id: string, type: string, t: string, props = {}): Block => ({ id, type, props, content: text(t), children: [] })

const root = mkdtempSync(join(tmpdir(), 'facteur-shots-'))
const app = await buildApp({ dataDir: join(root, 'data'), webDir: resolve('dist') })
await app.listen({ host: '127.0.0.1', port: 0 })
const url = `http://localhost:${(app.server.address() as AddressInfo).port}`
const { pages } = app.services
const servers = pages.create({ title: 'Serveurs', icon: '🖥️' })
const demo = pages.create({ title: 'Proxmox VE', icon: '📦', parentId: servers.id, blocks: [
  block('h1', 'heading', 'Mise à jour d’un nœud', { level: 2 }),
  block('p1', 'paragraph', 'Migrer les machines virtuelles vers un autre nœud avant de commencer.'),
  block('c1', 'checkListItem', 'Vérifier la sauvegarde de la nuit', { checked: true }),
  block('c2', 'checkListItem', 'Redémarrer le nœud'),
  block('k1', 'codeBlock', 'apt update && apt full-upgrade', { language: 'bash' }),
] })
pages.create({ title: 'Active Directory', icon: '🔑', parentId: servers.id })
const network = pages.create({ title: 'Réseau', icon: '🌐', blocks: [block('n1', 'paragraph', 'Règle pare-feu : le VLAN 20 ne joint pas Proxmox.')] })
pages.create({ title: 'PowerShell', icon: '💻', blocks: [block('s1', 'paragraph', 'Get-ADUser -Filter * liste les comptes.')] })
pages.create({ title: 'Sans icône, avec un titre assez long pour être coupé' })
pages.update(network.id, 1, { favorite: true })
for (const page of [network, servers, demo]) pages.markOpened(page.id)

const browser = await chromium.launch()
try {
  mkdirSync(folder, { recursive: true })
  for (const scheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ colorScheme: scheme, locale: 'fr-CA' })
    const page = await context.newPage()
    const route = scheme === 'light' ? 'setup' : 'login'
    await page.request.post(`${url}/api/${route}`, { data: { password: 'phrase de passe test' }, headers: { origin: url } })
    for (const width of widths.split(',').map(Number)) {
      await page.setViewportSize({ width, height: width < 1024 ? 844 : 900 })
      await page.goto(`${url}/${path.replace('DEMO', demo.id)}`)
      await page.waitForLoadState('networkidle')
      await page.screenshot({ path: join(folder, `${scheme}-${width}.png`) })
    }
    await context.close()
  }
} finally {
  await browser.close()
  await app.close()
  rmSync(root, { recursive: true, force: true })
}
