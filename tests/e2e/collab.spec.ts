import type { BrowserContext, Page as Tab } from '@playwright/test'
import type { Block } from '../../shared/types.ts'
import { expect, para, PASSWORD, test } from './fixtures.ts'

const body = (tab: Tab) => tab.getByLabel('Contenu de la page')
const title = (tab: Tab) => tab.getByLabel('Titre de la page')
const saved = (tab: Tab) => expect(tab.getByText('Enregistré', { exact: true })).toBeVisible()
const words = (blocks: Block[] | undefined) => JSON.stringify(blocks)

async function append(tab: Tab, line: string, text: string) {
  // Un onglet en arrière-plan ne redessine pas : comme une personne, on y passe avant d'écrire.
  await tab.bringToFront()
  await body(tab).getByText(line).click()
  await tab.keyboard.press('End')
  await tab.keyboard.type(text)
}

async function openTabs(context: BrowserContext, url: string, first: Tab): Promise<[Tab, Tab]> {
  const second = await context.newPage()
  await first.goto(url)
  await second.goto(url)
  await expect(body(first)).toContainText('Un')
  await expect(body(second)).toContainText('Un')
  return [first, second]
}

/** Coupe les envois d'un onglet seulement. */
const cut = (tab: Tab) => tab.route('**/api/pages/*/sync', (route) => route.abort())

test('deux onglets : chaque frappe apparaît dans l’autre, et tout est gardé', async ({ signedIn: wiki, page, context }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Un'), para('b', 'Deux')] })
  const [first, second] = await openTabs(context, `${wiki.url}/p/${id}`, page)
  await append(first, 'Un', ' alpha')
  await expect(body(second)).toContainText('Un alpha')
  await append(second, 'Deux', ' bravo')
  await expect(body(first)).toContainText('Deux bravo')
  await second.bringToFront()
  await title(second).fill('Notes communes')
  await expect(title(first)).toHaveValue('Notes communes')
  await saved(first)
  await saved(second)
  await expect.poll(() => words(wiki.pages.get(id)?.blocks)).toMatch(/Un alpha.*Deux bravo/)
  expect(wiki.pages.get(id)?.title).toBe('Notes communes')
  await expect(first.getByRole('dialog')).toBeHidden()
})

test('fermer un onglet coupé du serveur ne perd rien, même si l’autre a enregistré', async ({ signedIn: wiki, page, context }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Un'), para('b', 'Deux')] })
  // Sans canal entre onglets : c'est le cas où le brouillon partagé perdait le texte.
  await context.addInitScript(() => { Reflect.deleteProperty(globalThis, 'BroadcastChannel') })
  const [first, second] = await openTabs(context, `${wiki.url}/p/${id}`, page)
  await cut(first)
  await append(first, 'Un', ' alpha')
  await expect(first.getByText('Non enregistré')).toBeVisible()
  await append(second, 'Deux', ' bravo')
  await saved(second)
  await first.close()

  await second.reload()
  await expect(body(second)).toContainText('Un alpha')
  await expect(body(second)).toContainText('Deux bravo')
  await saved(second)
  await expect.poll(() => words(wiki.pages.get(id)?.blocks)).toMatch(/Un alpha.*Deux bravo/)
  expect(await second.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('draft')))).toEqual([])
})

test('deux navigateurs écrivent dans la même ligne : les deux textes restent', async ({ signedIn: wiki, page, browser }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Un')] })
  const other = await browser.newContext()
  await other.request.post(`${wiki.url}/api/login`, { data: { password: PASSWORD }, headers: { origin: wiki.url } })
  const tab = await other.newPage()
  await page.goto(`${wiki.url}/p/${id}`)
  await tab.goto(`${wiki.url}/p/${id}`)
  await expect(body(page)).toContainText('Un')
  await append(tab, 'Un', ' bravo')
  await saved(tab)
  await append(page, 'Un', ' alpha')
  await saved(page)
  await expect(body(page)).toContainText('alpha')
  await expect(body(page)).toContainText('bravo')
  await expect.poll(() => words(wiki.pages.get(id)?.blocks)).toMatch(/(alpha.*bravo|bravo.*alpha)/)
  await expect(page.getByRole('dialog')).toBeHidden()
  await other.close()
})

test('« Annuler » défait ma frappe, pas celle de l’autre onglet', async ({ signedIn: wiki, page, context }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Un'), para('b', 'Deux')] })
  const [first, second] = await openTabs(context, `${wiki.url}/p/${id}`, page)
  await append(first, 'Un', ' alpha')
  await append(second, 'Deux', ' bravo')
  await expect(body(first)).toContainText('Deux bravo')
  await body(first).press('Control+z')
  await expect(body(first)).not.toContainText('alpha')
  await expect(body(first)).toContainText('Deux bravo')
})

test('document remplacé pendant l’édition : mon texte devient une nouvelle page', async ({ signedIn: wiki, page }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Un')] })
  await page.goto(`${wiki.url}/p/${id}`)
  await expect(body(page)).toContainText('Un')
  wiki.pages.update(id, { blocks: [para('a', 'Version restaurée')] })
  await append(page, 'Un', ' alpha')
  await expect(body(page)).toContainText('Version restaurée')
  expect(words(wiki.pages.get(id)?.blocks)).not.toContain('alpha')
  await expect.poll(() => wiki.pages.tree().map((p) => p.title)).toContain('Notes (texte retrouvé)')
  const copy = wiki.pages.tree().find((p) => p.id !== id)!
  expect(words(wiki.pages.get(copy.id)?.blocks)).toContain('Un alpha')
})

test('un brouillon de l’ancienne version de l’application devient une nouvelle page', async ({ signedIn: wiki, page }) => {
  const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Un')] })
  await page.goto(wiki.url)
  await page.evaluate(([key, value]) => localStorage.setItem(key!, value!), [`facteur:draft:${id}`, JSON.stringify({ revision: 0, patch: { blocks: [para('a', 'Ancien texte')] } })])
  await page.goto(`${wiki.url}/p/${id}`)
  await expect(page.getByText(/Texte retrouvé/).first()).toBeVisible()
  await expect(body(page)).toContainText('Un')
  const copy = wiki.pages.tree().find((p) => p.id !== id)!
  expect(words(wiki.pages.get(copy.id)?.blocks)).toContain('Ancien texte')
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('draft')))).toEqual([])
})
