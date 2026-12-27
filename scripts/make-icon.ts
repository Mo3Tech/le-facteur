/** Dessine l'icône de l'application (enveloppe sur verre bleu royal). Utilisation : node scripts/make-icon.ts */
import { chromium } from '@playwright/test'

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 512, height: 512 } })
await page.setContent(`<style>body{margin:0;background:transparent}</style>
<svg width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6f8fff"/><stop offset="1" stop-color="#1f3bb0"/></linearGradient>
    <linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#g)"/>
  <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#s)"/>
  <rect x="112" y="156" width="288" height="200" rx="30" fill="#fff"/><path d="M124 178l132 104 132-104" fill="none" stroke="#2b4fd0" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`)
await page.screenshot({ path: 'desktop/assets/icon.png', omitBackground: true })
await browser.close()
