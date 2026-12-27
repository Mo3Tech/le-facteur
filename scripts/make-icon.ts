/** Dessine l'icône de l'application (¶ sur verre vermillon). Utilisation : node scripts/make-icon.ts */
import { chromium } from '@playwright/test'

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 512, height: 512 } })
await page.setContent(`<style>body{margin:0;background:transparent}</style>
<svg width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e8704f"/><stop offset="1" stop-color="#9c2c18"/></linearGradient>
    <linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#g)"/>
  <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#s)"/>
  <path d="M356 124H222a82 82 0 0 0 0 164h28v112h38V164h30v236h38z" fill="#fffaf4"/>
</svg>`)
await page.screenshot({ path: 'desktop/assets/icon.png', omitBackground: true })
await browser.close()
