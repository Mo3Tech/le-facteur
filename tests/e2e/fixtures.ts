import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test as base } from '@playwright/test'
import type { Services } from '../../server/app.ts'
import { buildApp } from '../../server/app.ts'
import type { Block } from '../../shared/types.ts'

export const PASSWORD = 'phrase de passe test'

export const para = (id: string, text: string): Block => ({
  id, type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [],
})

type Wiki = Services & { url: string; dataDir: string }

export const test = base.extend<{ wiki: Wiki; signedIn: Wiki }>({
  // Playwright exige la forme déstructurée, même vide.
  // oxlint-disable-next-line no-empty-pattern
  wiki: async ({}, use) => {
    const root = mkdtempSync(join(tmpdir(), 'facteur-e2e-'))
    const dataDir = join(root, 'data')
    const app = await buildApp({ dataDir, webDir: resolve('dist') })
    await app.listen({ host: '127.0.0.1', port: 0 })
    const { port } = app.server.address() as AddressInfo
    await use({ ...app.services, dataDir, url: `http://localhost:${port}` })
    await app.close()
    rmSync(root, { recursive: true, force: true })
  },
  signedIn: async ({ wiki, page }, use) => {
    const response = await page.request.post(`${wiki.url}/api/setup`, { data: { password: PASSWORD }, headers: { origin: wiki.url } })
    expect(response.ok()).toBe(true)
    await use(wiki)
  },
})

export { expect }
