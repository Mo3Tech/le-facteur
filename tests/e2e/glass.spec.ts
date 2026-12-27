import type { Page as Tab } from '@playwright/test'
import { expect, para, test } from './fixtures.ts'

/** Plus faible contraste entre une couleur de texte et tous les pixels réellement affichés d'une zone. */
async function lowestContrast(tab: Tab, zone: string, token: string): Promise<number> {
  const style = await tab.addStyleTag({ content: `${zone} *, ${zone} *::before { color: transparent !important; caret-color: transparent !important } ${zone} :is(svg, kbd) { visibility: hidden !important }` })
  const image = (await tab.locator(zone).first().screenshot({ animations: 'disabled' })).toString('base64')
  await style.evaluate((el) => (el as Element).remove())
  return tab.evaluate(async ({ image, token }) => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const luminance = ([r, g, b]: number[]) => [r!, g!, b!].map((v) => v / 255)
      .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0)
    canvas.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token)
    canvas.fillRect(0, 0, 1, 1)
    const text = luminance([...canvas.getImageData(0, 0, 1, 1).data])
    const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
    canvas.canvas.width = picture.width
    canvas.canvas.height = picture.height
    canvas.drawImage(picture, 0, 0)
    const { data } = canvas.getImageData(0, 0, picture.width, picture.height)
    const ratios: number[] = []
    for (let i = 0; i < data.length; i += 4 * 37) {
      const back = luminance([data[i]!, data[i + 1]!, data[i + 2]!])
      ratios.push((Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05))
    }
    ratios.sort((a, b) => a - b)
    // 2 % écartés : filets, bordures et bouton d'accent ne portent pas ce texte.
    return ratios[Math.floor(ratios.length * 0.02)]!
  }, { image, token })
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme, viewport: { width: 1280, height: 800 }, bypassCSP: true })

    test('le verre laisse passer le fond et le texte secondaire garde 4,5:1', async ({ signedIn: wiki, page }) => {
      const { id } = wiki.pages.create({ title: 'Notes', blocks: [para('a', 'Texte')] })
      await page.goto(`${wiki.url}/p/${id}`)
      await expect(page.getByLabel('Contenu de la page')).toContainText('Texte')
      const alpha = await page.locator('.home').evaluate((el) => {
        const canvas = document.createElement('canvas').getContext('2d')!
        canvas.fillStyle = getComputedStyle(el).backgroundColor
        canvas.fillRect(0, 0, 1, 1)
        return canvas.getImageData(0, 0, 1, 1).data[3]!
      })
      expect(alpha).toBeLessThan(230)
      for (const zone of ['.home', '.content']) expect(await lowestContrast(page, zone, '--ink-soft'), zone).toBeGreaterThanOrEqual(4.5)
      await page.getByRole('button', { name: 'Actions de la page' }).click()
      expect(await lowestContrast(page, '.menu-list', '--ink'), 'menu').toBeGreaterThanOrEqual(4.5)
      expect(await page.locator('.menu-list').evaluate((el) => getComputedStyle(el).backdropFilter)).toContain('blur')
    })
  })
}

test('« réduire la transparence » rend les surfaces opaques', async ({ signedIn: wiki, page }) => {
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
  await page.goto(wiki.url)
  const background = await page.locator('.home').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(background).toMatch(/^rgb\(/)
})
