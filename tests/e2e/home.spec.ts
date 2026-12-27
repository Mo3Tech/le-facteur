import { expect, PASSWORD, test } from './fixtures.ts'

test('premier démarrage : créer le mot de passe, se déconnecter du navigateur, se reconnecter', async ({ wiki, page, context }) => {
  await page.goto(wiki.url)
  await page.getByLabel('Mot de passe', { exact: true }).fill('court')
  await page.getByRole('button', { name: 'Créer mon wiki' }).click()
  await expect(page.getByRole('alert')).toContainText('12 caractères')
  await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Créer mon wiki' }).click()
  await expect(page.getByRole('heading', { name: 'Votre wiki est vide' })).toBeVisible()

  await context.clearCookies()
  await page.reload()
  await page.getByLabel('Mot de passe', { exact: true }).fill('mauvais mot de passe')
  await page.getByRole('button', { name: 'Ouvrir' }).click()
  await expect(page.getByRole('alert')).toContainText('Mot de passe incorrect')
  await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Votre wiki est vide' })).toBeVisible()
})

test('créer une page puis une sous-page', async ({ signedIn: wiki, page }) => {
  await page.goto(wiki.url)
  await page.getByRole('button', { name: 'Nouvelle page' }).first().click()
  await expect(page).toHaveURL(/\/p\//)
  const parent = wiki.pages.tree()[0]!
  wiki.pages.update(parent.id, 1, { title: 'Serveurs' })
  await page.goto(wiki.url)
  const pages = page.getByRole('region', { name: 'Pages' })
  await pages.getByRole('button', { name: 'Ajouter une page dans Serveurs' }).click()
  await expect(page).toHaveURL(/\/p\//)
  await expect.poll(() => wiki.pages.tree().length).toBe(2)
  expect(wiki.pages.tree().find((p) => p.id !== parent.id)?.parentId).toBe(parent.id)
})

test('l’arbre s’ouvre et se referme, une section repliée le reste après rechargement', async ({ signedIn: wiki, page }) => {
  const parent = wiki.pages.create({ title: 'Serveurs', icon: '🖥' })
  wiki.pages.create({ title: 'Proxmox', parentId: parent.id })
  await page.goto(wiki.url)
  const pages = page.getByRole('region', { name: 'Pages' })
  await expect(pages.getByRole('link', { name: 'Proxmox' })).toBeHidden()
  await pages.getByRole('button', { name: 'Déplier Serveurs' }).click()
  await expect(pages.getByRole('link', { name: 'Proxmox' })).toBeVisible()
  await page.reload()
  await expect(pages.getByRole('link', { name: 'Proxmox' })).toBeVisible()
  await page.getByRole('button', { name: 'Pages', exact: true }).click()
  await expect(pages.getByRole('link', { name: 'Serveurs' })).toBeHidden()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Pages', exact: true })).toHaveAttribute('aria-expanded', 'false')
})

test('récents et favoris apparaissent dans leur section', async ({ signedIn: wiki, page }) => {
  const vpn = wiki.pages.create({ title: 'VPN' })
  wiki.pages.update(vpn.id, 1, { favorite: true })
  wiki.pages.markOpened(vpn.id)
  await page.goto(wiki.url)
  await expect(page.getByRole('region', { name: 'Récents' }).getByRole('link', { name: 'VPN' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Favoris' }).getByRole('link', { name: 'VPN' })).toBeVisible()
})

test('chargement, puis erreur avec Réessayer', async ({ signedIn: wiki, page }) => {
  wiki.pages.create({ title: 'VPN' })
  let fail = true
  await page.route('**/api/home', async (route) => {
    await new Promise((done) => setTimeout(done, 300))
    return fail ? route.abort() : route.continue()
  })
  await page.goto(wiki.url)
  await expect(page.getByRole('status', { name: 'Chargement' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Impossible de joindre le wiki')
  fail = false
  await page.getByRole('button', { name: 'Réessayer' }).click()
  await expect(page.getByRole('link', { name: 'VPN' })).toBeVisible()
})

test('une session fermée ramène à la connexion', async ({ signedIn: wiki, page, context }) => {
  wiki.pages.create({ title: 'VPN' })
  await page.goto(wiki.url)
  await expect(page.getByRole('link', { name: 'VPN' })).toBeVisible()
  await context.clearCookies()
  await page.getByRole('button', { name: 'Nouvelle page' }).first().click()
  await expect(page.getByRole('button', { name: 'Ouvrir' })).toBeVisible()
})

test('au clavier : tout s’atteint, le focus se voit', async ({ signedIn: wiki, page }) => {
  wiki.pages.create({ title: 'VPN' })
  await page.goto(wiki.url)
  const link = page.getByRole('region', { name: 'Pages' }).getByRole('link', { name: 'VPN' })
  await expect(link).toBeVisible()
  for (let i = 0; i < 15 && !(await link.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(link).toBeFocused()
  expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/p\//)
})

for (const width of [375, 768, 1280, 1920]) {
  test(`${width} px : aucun débordement, cibles d’au moins 44 px`, async ({ signedIn: wiki, page }) => {
    const parent = wiki.pages.create({ title: 'Un titre interminable '.repeat(9) })
    wiki.pages.create({ title: 'motsansespace'.repeat(15), parentId: parent.id })
    wiki.pages.markOpened(parent.id)
    await page.setViewportSize({ width, height: 800 })
    await page.goto(wiki.url)
    await page.getByRole('button', { name: /^Déplier/ }).click()
    await expect(page.getByRole('link', { name: /motsansespace/ })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    const small = await page.locator('button:visible, a:visible').evaluateAll((els) =>
      els.filter((el) => { const r = el.getBoundingClientRect(); return r.height < 44 || r.width < 44 }).map((el) => el.outerHTML.slice(0, 120)))
    expect(small).toEqual([])
  })
}
