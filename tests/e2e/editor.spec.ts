import type { Page as Tab } from '@playwright/test'
import type { Block } from '../../shared/types.ts'
import { expect, para, test } from './fixtures.ts'

const body = (tab: Tab) => tab.getByLabel('Contenu de la page')
const title = (tab: Tab) => tab.getByLabel('Titre de la page')
const saved = (tab: Tab) => expect(tab.getByText('Enregistré', { exact: true })).toBeVisible()
const linkTo = (pageId: string): Block => ({
  id: 'lien', type: 'paragraph', props: {}, content: [{ type: 'pageLink', props: { pageId } }], children: [],
} as Block)

test('écrire un titre et du texte, retrouvés après rechargement et par la recherche', async ({ signedIn: wiki, page }) => {
  const { id } = wiki.pages.create({})
  await page.goto(`${wiki.url}/p/${id}`)
  await expect(title(page)).toBeFocused()
  await page.keyboard.type('Pare-feu')
  await page.keyboard.press('Enter')
  await expect(body(page)).toBeFocused()
  await page.keyboard.type('Règle du VLAN 20')
  await saved(page)
  await page.reload()
  await expect(title(page)).toHaveValue('Pare-feu')
  await expect(body(page)).toContainText('Règle du VLAN 20')
  expect(wiki.index.search('vlan', { exact: false }).hits.map((hit) => hit.pageId)).toEqual([id])
})

test('« / » insère un titre', async ({ signedIn: wiki, page }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', '')] })
  await page.goto(`${wiki.url}/p/${id}`)
  await body(page).click()
  await page.keyboard.type('/titre 2')
  await page.getByRole('option', { name: /Titre 2/ }).first().click()
  await page.keyboard.type('Sauvegardes')
  await expect(body(page).getByRole('heading', { level: 2, name: 'Sauvegardes' })).toBeVisible()
  await saved(page)
  expect(wiki.pages.get(id)?.blocks[0]?.type).toBe('heading')
})

test('« @ » crée un lien, qui suit un renommage et mène à la page', async ({ signedIn: wiki, page }) => {
  const target = wiki.pages.create({ title: 'Réseau' })
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', '')] })
  await page.goto(`${wiki.url}/p/${id}`)
  await body(page).click()
  await page.keyboard.type('Voir @reseau')
  await page.getByRole('option', { name: /Réseau/ }).click()
  await expect(body(page).getByRole('link', { name: 'Réseau' })).toBeVisible()
  await saved(page)
  expect(wiki.pages.backlinks(target.id).map((p) => p.id)).toEqual([id])

  wiki.pages.update(target.id, 1, { title: 'Réseau du bureau' })
  await page.reload()
  await body(page).getByRole('link', { name: 'Réseau du bureau' }).click()
  await expect(page).toHaveURL(`${wiki.url}/p/${target.id}`)
  await expect(page.getByRole('region', { name: 'Pages qui pointent ici' }).getByRole('link', { name: 'Notes' })).toBeVisible()
})

test('un lien vers une page supprimée le dit', async ({ signedIn: wiki, page }) => {
  const target = wiki.pages.create({ title: 'Réseau' })
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [linkTo(target.id)] })
  wiki.pages.trash(target.id)
  await page.goto(`${wiki.url}/p/${id}`)
  await expect(body(page).getByText('Page supprimée')).toBeVisible()
})

test('réseau coupé, onglet fermé, réouverture : le texte est proposé', async ({ signedIn: wiki, page, context }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Début')] })
  await page.goto(`${wiki.url}/p/${id}`)
  await expect(body(page)).toContainText('Début')
  await context.route('**/api/pages/*', (route) => route.request().method() === 'PATCH' ? route.abort() : route.continue())
  // L'envoi fait à la fermeture de l'onglet échappe à l'interception de Playwright : le serveur doit aussi refuser.
  const update = wiki.pages.update
  wiki.pages.update = () => { throw new Error('coupure') }
  await body(page).getByText('Début').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' et suite')
  await expect(page.getByText('Non enregistré')).toBeVisible()
  await page.close()
  expect(wiki.pages.get(id)?.revision).toBe(1)

  await context.unroute('**/api/pages/*')
  const again = await context.newPage()
  await again.goto(`${wiki.url}/p/${id}`)
  const resume = again.getByRole('button', { name: 'Reprendre ce texte' })
  await expect(resume).toBeVisible()
  wiki.pages.update = update
  await resume.click()
  await expect(body(again)).toContainText('Début et suite')
  await saved(again)
  expect(JSON.stringify(wiki.pages.get(id)?.blocks)).toContain('Début et suite')
})

for (const reopen of [false, true]) {
  test(`réponse perdue après l’enregistrement, ${reopen ? 'puis réouverture' : 'puis nouvelle tentative'} : ni conflit ni brouillon`, async ({ signedIn: wiki, page, context }) => {
    const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Début')] })
    await page.goto(`${wiki.url}/p/${id}`)
    let lost = false
    await context.route('**/api/pages/*', async (route) => {
      if (route.request().method() !== 'PATCH' || lost) return route.continue()
      lost = true
      await route.fetch()
      return route.abort()
    })
    await body(page).getByText('Début').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' et suite')
    await expect(page.getByText('Non enregistré')).toBeVisible()
    expect(wiki.pages.get(id)?.revision).toBe(2)
    if (reopen) await page.reload()
    await expect(page.getByText('Enregistré', { exact: true })).toBeVisible({ timeout: 12_000 })
    await expect(body(page)).toContainText('Début et suite')
    await expect(page.getByRole('dialog')).toBeHidden()
    expect(wiki.pages.get(id)?.revision).toBe(2)
  })
}

test('réponse perdue, puis frappe : la suite s’enregistre sans conflit', async ({ signedIn: wiki, page, context }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Début')] })
  await page.goto(`${wiki.url}/p/${id}`)
  let lost = false
  await context.route('**/api/pages/*', async (route) => {
    if (route.request().method() !== 'PATCH' || lost) return route.continue()
    lost = true
    await route.fetch()
    return route.abort()
  })
  await body(page).getByText('Début').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' et')
  await expect(page.getByText('Non enregistré')).toBeVisible()
  await page.keyboard.type(' suite')
  await expect(page.getByText('Enregistré', { exact: true })).toBeVisible({ timeout: 12_000 })
  await expect(page.getByRole('dialog')).toBeHidden()
  expect(JSON.stringify(wiki.pages.get(id)?.blocks)).toContain('Début et suite')
})

for (const { choice, kept, copied } of [
  { choice: 'Garder ma version', kept: 'texte local', copied: 'texte distant' },
  { choice: 'Garder l’autre version', kept: 'texte distant', copied: 'texte local' },
]) {
  test(`conflit, « ${choice} » : l’autre texte devient une nouvelle page`, async ({ signedIn: wiki, page }) => {
    const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'commun')] })
    await page.goto(`${wiki.url}/p/${id}`)
    await expect(body(page)).toContainText('commun')
    wiki.pages.update(id, 1, { blocks: [para('a', 'texte distant')] })
    await body(page).getByText('commun').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' texte local')
    const dialog = page.getByRole('dialog', { name: 'Cette page a été modifiée ailleurs' })
    await expect(dialog).toContainText('texte distant')
    await expect(dialog).toContainText('commun texte local')
    await dialog.getByRole('button', { name: choice }).click()
    await expect(dialog).toBeHidden()
    await expect(body(page)).toContainText(kept)
    await expect.poll(() => JSON.stringify(wiki.pages.get(id)?.blocks)).toContain(kept)
    const copy = wiki.pages.tree().find((p) => p.id !== id)!
    expect(copy.title).toBe('Notes (autre version)')
    expect(JSON.stringify(wiki.pages.get(copy.id)?.blocks)).toContain(copied)
  })
}

test('une image collée reste visible après rechargement', async ({ signedIn: wiki, page }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', '')] })
  await page.goto(`${wiki.url}/p/${id}`)
  await body(page).click()
  await body(page).evaluate(async (el) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 8, height: 8 })
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([blob], 'capture.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  const image = body(page).locator('img[src^="/api/files/"]')
  await expect(image).toBeVisible()
  await saved(page)
  await page.reload()
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(8)
})

test('/p/:id#bloc défile jusqu’au bloc', async ({ signedIn: wiki, page }) => {
  const blocks = Array.from({ length: 80 }, (_, i) => para(`b${i}`, `Ligne ${i}`))
  const { id } = wiki.pages.create({ title: 'Longue', blocks })
  await page.goto(`${wiki.url}/p/${id}#b70`)
  await expect(body(page).getByText('Ligne 70', { exact: true })).toBeInViewport()
})

test('supprimer envoie la branche à la corbeille, « Annuler » la ramène', async ({ signedIn: wiki, page }) => {
  const parent = wiki.pages.create({ title: 'Serveurs' })
  wiki.pages.create({ title: 'Proxmox', parentId: parent.id })
  await page.goto(`${wiki.url}/p/${parent.id}`)
  await page.getByRole('button', { name: 'Actions de la page' }).click()
  await page.getByRole('menuitem', { name: 'Supprimer' }).click()
  await expect(page.getByText('2 pages dans la corbeille')).toBeVisible()
  expect(wiki.pages.tree()).toEqual([])
  await page.getByRole('button', { name: 'Annuler' }).click()
  await expect(page).toHaveURL(`${wiki.url}/p/${parent.id}`)
  await expect(title(page)).toHaveValue('Serveurs')
  expect(wiki.pages.tree()).toHaveLength(2)
})

test('favori, icône et déplacement', async ({ signedIn: wiki, page }) => {
  const parent = wiki.pages.create({ title: 'Serveurs' })
  const { id } = wiki.pages.create({ title: 'Proxmox' })
  await page.goto(`${wiki.url}/p/${id}`)
  await page.getByRole('button', { name: 'Favori' }).click()
  await expect(page.getByRole('button', { name: 'Favori' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Changer l’icône' }).click()
  await page.getByLabel('Émoji').fill('📦')
  await page.getByRole('button', { name: 'Appliquer' }).click()
  await saved(page)
  expect(wiki.pages.get(id)).toMatchObject({ favorite: true, icon: '📦' })

  await page.getByRole('button', { name: 'Actions de la page' }).click()
  await page.getByRole('menuitem', { name: 'Déplacer' }).click()
  const dialog = page.getByRole('dialog', { name: 'Déplacer la page' })
  await expect(dialog.getByRole('button', { name: 'Proxmox' })).toBeHidden()
  await dialog.getByRole('button', { name: 'Serveurs' }).click()
  await expect(page.getByRole('navigation', { name: 'Fil d’Ariane' })).toContainText('Serveurs')
  expect(wiki.pages.get(id)?.parentId).toBe(parent.id)
})

test('quitter la page aussitôt après la frappe n’en perd rien', async ({ signedIn: wiki, page }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Début')] })
  await page.goto(`${wiki.url}/p/${id}`)
  await title(page).fill('Notes du soir')
  await page.getByRole('button', { name: 'Retour' }).click()
  await page.getByRole('region', { name: 'Pages' }).getByRole('link', { name: 'Notes du soir' }).click()
  await expect(title(page)).toHaveValue('Notes du soir')
  await expect(page.getByRole('button', { name: 'Reprendre ce texte' })).toBeHidden()
  expect(wiki.pages.get(id)?.title).toBe('Notes du soir')
})

test('ouvrir une page sans y toucher n’enregistre rien', async ({ signedIn: wiki, page }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Début')] })
  await page.goto(`${wiki.url}/p/${id}`)
  await body(page).getByText('Début').click()
  await page.waitForTimeout(1500)
  expect(wiki.pages.get(id)?.revision).toBe(1)
})

test('page inconnue', async ({ signedIn: wiki, page }) => {
  await page.goto(`${wiki.url}/p/inconnue`)
  await expect(page.getByRole('heading', { name: 'Page introuvable' })).toBeVisible()
})

for (const width of [375, 768, 1280, 1920]) {
  test(`page à ${width} px : aucun débordement, commandes d’au moins 44 px`, async ({ signedIn: wiki, page }) => {
    const parent = wiki.pages.create({ title: 'Un parent au titre interminable '.repeat(5) })
    const { id } = wiki.pages.create({ title: 'motsansespace'.repeat(12), parentId: parent.id, blocks: [
      para('a', 'x'.repeat(400)), { ...para('b', 'commande '.repeat(60)), type: 'codeBlock' }, linkTo(parent.id),
    ] })
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`${wiki.url}/p/${id}`)
    await expect(body(page).getByRole('link')).toBeVisible()
    const wide = await page.locator('.content').evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(wide).toBeLessThanOrEqual(0)
    const small = await page.locator('.page-bar :is(button, a):visible, .page-foot :is(button, a):visible, .page-icon-button').evaluateAll((els) =>
      els.filter((el) => { const r = el.getBoundingClientRect(); return r.height < 44 || r.width < 44 }).map((el) => el.outerHTML.slice(0, 120)))
    expect(small).toEqual([])
  })
}
