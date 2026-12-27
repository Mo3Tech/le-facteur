import { readFileSync } from 'node:fs'
import { expect, para, test } from './fixtures.ts'

test('le thème choisi s’applique et reste après rechargement', async ({ signedIn: wiki, page }) => {
  await page.goto(`${wiki.url}/settings`)
  await page.getByRole('radio', { name: 'Sombre' }).check()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('radio', { name: 'Sombre' })).toBeChecked()
})

test('corbeille : restaurer une page, puis vider après confirmation', async ({ signedIn: wiki, page }) => {
  for (const title of ['Gardée', 'Jetée']) wiki.pages.trash(wiki.pages.create({ title }).id)
  await page.goto(`${wiki.url}/settings`)
  await page.getByRole('button', { name: 'Restaurer Gardée' }).click()
  await expect(page.getByRole('button', { name: 'Restaurer Gardée' })).toBeHidden()
  expect(wiki.pages.tree().map((p) => p.title)).toEqual(['Gardée'])

  await page.getByRole('button', { name: 'Vider la corbeille' }).click()
  const dialog = page.getByRole('dialog', { name: 'Vider la corbeille ?' })
  await expect(dialog).toContainText('définitivement')
  await dialog.getByRole('button', { name: 'Annuler' }).click()
  expect(wiki.pages.trashed()).toHaveLength(1)
  await page.getByRole('button', { name: 'Vider la corbeille' }).click()
  await dialog.getByRole('button', { name: 'Supprimer définitivement' }).click()
  await expect(page.getByText('La corbeille est vide.')).toBeVisible()
  expect(wiki.pages.trashed()).toEqual([])
  expect(wiki.pages.tree().map((p) => p.title)).toEqual(['Gardée'])
})

test('exporter, puis importer le même fichier et lire le rapport', async ({ signedIn: wiki, page }) => {
  wiki.pages.create({ title: 'Réseau', blocks: [para('a', 'VLAN')] })
  await page.goto(`${wiki.url}/settings`)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Exporter en Markdown' }).click()])
  const path = await download.path()
  expect(readFileSync(path).subarray(0, 2).toString()).toBe('PK')
  await page.getByLabel('Importer un fichier ZIP').setInputFiles({ name: 'notion.zip', mimeType: 'application/zip', buffer: readFileSync(path) })
  await expect(page.getByText('1 page importée, 0 image')).toBeVisible()
  expect(wiki.pages.tree()).toHaveLength(3)
  await page.getByLabel('Importer un fichier ZIP').setInputFiles({ name: 'faux.zip', mimeType: 'application/zip', buffer: Buffer.from('non') })
  await expect(page.getByRole('alert')).toContainText('Rien n’a été importé')
})

test('sauvegarder maintenant affiche la date et le dossier', async ({ signedIn: wiki, page }) => {
  await page.goto(`${wiki.url}/settings`)
  await expect(page.getByText('Aucune sauvegarde')).toBeVisible()
  await page.getByRole('button', { name: 'Sauvegarder maintenant' }).click()
  await expect(page.getByText(/^Dernière sauvegarde : /)).toBeVisible()
  await expect(page.getByText(wiki.backups.status().folder)).toBeVisible()
})

for (const width of [375, 1280]) {
  test(`réglages à ${width} px : aucun débordement, cibles d’au moins 44 px`, async ({ signedIn: wiki, page }) => {
    wiki.pages.trash(wiki.pages.create({ title: 'motsansespace'.repeat(12) }).id)
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`${wiki.url}/settings`)
    await expect(page.getByRole('button', { name: /^Restaurer mots/ })).toBeVisible()
    expect(await page.locator('.content').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    const small = await page.locator('.settings :is(button, a, label.choice, label.button):visible').evaluateAll((els) =>
      els.filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.outerHTML.slice(0, 120)))
    expect(small).toEqual([])
  })
}
