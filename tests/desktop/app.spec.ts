import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test as base } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

type Desktop = { app: ElectronApplication; window: Page; folder: string }

const launch = async (folder: string) => {
  // FACTEUR_EXE vise l'application installable; sinon le code compilé tourne dans Electron.
  const executablePath = process.env.FACTEUR_EXE
  const app = await _electron.launch({ executablePath, args: executablePath ? [] : ['.'], env: { ...process.env as Record<string, string>, FACTEUR_HOME: folder } })
  return { app, window: await app.firstWindow() }
}

const test = base.extend<{ desktop: Desktop }>({
  // oxlint-disable-next-line no-empty-pattern
  desktop: async ({}, use) => {
    const folder = mkdtempSync(join(tmpdir(), 'facteur-desktop-'))
    const opened = await launch(folder)
    await use({ ...opened, folder })
    await opened.app.close().catch(() => {})
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  },
})

test('s’ouvre sans mot de passe ni port réseau; une page écrite revient après redémarrage', async ({ desktop }) => {
  const { app, window, folder } = desktop
  await window.getByRole('button', { name: 'Créer une page' }).click()
  await window.getByLabel('Titre de la page').fill('Réseau du bureau')
  await window.keyboard.press('Enter')
  await window.keyboard.type('Le VLAN 20')
  await expect(window.getByText('Enregistré', { exact: true })).toBeVisible()
  const handles = await app.evaluate(() => process.getActiveResourcesInfo().filter((name) => name === 'TCPServerWrap'))
  expect(handles).toEqual([])
  await app.close()

  const again = await launch(folder)
  await expect(again.window.getByRole('button', { name: /Rechercher/ })).toBeVisible()
  await again.window.keyboard.press('Control+k')
  await again.window.keyboard.type('vlan')
  await expect(again.window.getByRole('option')).toContainText('Réseau du bureau')
  await again.app.close()
})

test('la page ne peut ni atteindre Node ni quitter l’application', async ({ desktop: { app, window } }) => {
  await expect(window.getByRole('button', { name: 'Créer une page' })).toBeVisible()
  expect(await window.evaluate(() => ['require', 'process', 'module'].filter((name) => name in globalThis))).toEqual([])
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { opened })
    shell.openExternal = async (url: string) => { opened.push(url) }
  })
  await window.evaluate(() => { self.open('https://exemple.ca/'); self.open('file:///C:/Windows/System32/calc.exe'); self.location.href = 'https://exemple.ca/deux' })
  await window.waitForTimeout(500)
  expect(window.url()).toMatch(/^app:\/\/facteur\//)
  expect(app.windows()).toHaveLength(1)
  expect(await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual(['https://exemple.ca/', 'https://exemple.ca/deux'])
})

test('le terminal exécute une commande PowerShell et la garde quand on le masque', async ({ desktop: { window } }) => {
  await window.getByRole('button', { name: 'Terminal' }).click()
  const terminal = window.getByRole('region', { name: 'Terminal PowerShell' })
  await expect(terminal.locator('.xterm-rows')).toContainText('>', { timeout: 20_000 })
  await window.keyboard.type('"total $(40 + 2) v$($PSVersionTable.PSVersion.Major)"\r')
  await expect(terminal.locator('.xterm-rows')).toContainText(/total 42 v[57]/, { timeout: 10_000 })
  const unused = await terminal.locator('.terminal-screen').evaluate((el) => el.clientHeight - el.querySelector('.xterm-screen')!.clientHeight)
  expect(unused).toBeLessThan(40)
  await window.keyboard.press('Control+Backquote')
  await expect(terminal).toBeHidden()
  await window.keyboard.press('Control+Backquote')
  await expect(terminal.locator('.xterm-rows')).toContainText('total 42')
  await window.keyboard.type('exit\r')
  await expect(terminal).toBeHidden()
})

test('image, export et import passent sans serveur réseau', async ({ desktop: { window } }) => {
  await window.getByRole('button', { name: 'Créer une page' }).click()
  await window.getByLabel('Titre de la page').fill('Schéma')
  await expect(window.getByText('Enregistré', { exact: true })).toBeVisible()
  const sizes = await window.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 900, height: 900 })
    const context = canvas.getContext('2d')!
    const noise = context.createImageData(900, 900)
    for (let i = 0; i < noise.data.length; i++) noise.data[i] = i % 4 === 3 ? 255 : Math.random() * 255
    context.putImageData(noise, 0, 0)
    const image = await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!)))
    const { url } = await (await fetch('/api/files', { method: 'POST', body: image, headers: { 'content-type': 'application/octet-stream' } })).json() as { url: string }
    return [image.size, (await (await fetch(url)).blob()).size]
  })
  expect(sizes[0]).toBeGreaterThan(1_000_000)
  expect(sizes[1]).toBe(sizes[0])
  const zip = Buffer.from(await window.evaluate(async () => [...new Uint8Array(await (await fetch('/api/export')).arrayBuffer())]))
  await window.getByRole('button', { name: 'Réglages' }).click()
  await window.getByLabel('Importer un fichier ZIP').setInputFiles({ name: 'export.zip', mimeType: 'application/zip', buffer: zip })
  await expect(window.getByText('1 page importée, 0 image')).toBeVisible()
})

test('fermer la fenêtre juste après avoir tapé ne perd rien', async ({ desktop: { app, window, folder } }) => {
  await window.getByRole('button', { name: 'Créer une page' }).click()
  await window.getByLabel('Titre de la page').fill('Dernière minute')
  await window.keyboard.press('Enter')
  await window.keyboard.type('Phrase tapée avant de fermer')
  const closed = app.waitForEvent('close')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await closed

  const again = await launch(folder)
  await again.window.getByRole('link', { name: 'Dernière minute' }).first().click()
  await expect(again.window.getByText('Phrase tapée avant de fermer')).toBeVisible()
  await expect(again.window.getByRole('dialog')).toBeHidden()
  await again.app.close()
})
