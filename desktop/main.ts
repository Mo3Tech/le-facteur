import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, shell } from 'electron'
import { buildApp } from '../server/app.ts'
import { startMaintenance } from '../server/maintenance.ts'
import { ORIGIN, respond } from './protocol.ts'
import { connectTerminal } from './terminal.ts'

const TITLE_BAR = 44

app.setName('Le Facteur')
// Pour les tests : des données à part, jamais celles de la personne.
if (process.env.FACTEUR_HOME) app.setPath('userData', process.env.FACTEUR_HOME)
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

let window: BrowserWindow | null = null

const symbolColor = () => nativeTheme.shouldUseDarkColors ? '#eef2ff' : '#0f1530'

/** Un lien vers l'extérieur s'ouvre dans le navigateur habituel, jamais dans l'application. */
function openOutside(url: string): void {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
}

function openWindow(): void {
  const created = new BrowserWindow({
    width: 1280, height: 840, minWidth: 380, minHeight: 480, show: false,
    title: 'Le Facteur',
    icon: join(import.meta.dirname, '../desktop/assets/icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: symbolColor(), height: TITLE_BAR },
    // Verre de Windows 11 : le bureau se devine derrière la fenêtre.
    backgroundMaterial: 'acrylic',
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  })
  window = created
  const page = created.webContents
  // Le correcteur de Windows suffit : aucun dictionnaire n'est téléchargé.
  page.session.setSpellCheckerDictionaryDownloadURL(`${ORIGIN}/dictionnaires/`)
  page.session.setSpellCheckerLanguages(['fr', 'en-US'])
  page.session.setPermissionRequestHandler((_page, permission, answer) => answer(permission === 'clipboard-sanitized-write'))
  page.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' } })
  page.on('will-navigate', (event) => {
    if (event.url.startsWith(`${ORIGIN}/`)) return
    event.preventDefault()
    openOutside(event.url)
  })
  connectTerminal(page)
  created.once('ready-to-show', () => created.show())
  created.once('closed', () => { window = null })
  void created.loadURL(`${ORIGIN}/`)
}

async function start(): Promise<void> {
  await app.whenReady()
  const home = app.getPath('userData')
  const wiki = await buildApp({ dataDir: join(home, 'data'), webDir: join(import.meta.dirname, '../dist'), isDesktop: true })
  startMaintenance(wiki)
  protocol.handle('app', (request) => respond(wiki, request))

  ipcMain.on('theme', (event, theme: unknown) => {
    if (event.senderFrame?.origin !== ORIGIN || (theme !== 'system' && theme !== 'light' && theme !== 'dark')) return
    nativeTheme.themeSource = theme
  })
  nativeTheme.on('updated', () => window?.setTitleBarOverlay({ color: '#00000000', symbolColor: symbolColor(), height: TITLE_BAR }))
  app.on('will-quit', (event) => {
    event.preventDefault()
    // exit() et non quit() : une seconde demande d'arrêt serait ignorée, et le programme resterait en arrière-plan.
    void wiki.close().finally(() => app.exit())
  })
  app.on('window-all-closed', () => app.quit())
  openWindow()
  wiki.services.index.vocabulary.load()
}

// Deux copies ouvertes écriraient dans la même base : la seconde ramène la première au premier plan.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  start().catch((error: unknown) => {
    dialog.showErrorBox('Le Facteur ne peut pas démarrer', error instanceof Error ? error.message : String(error))
    app.exit(1)
  })
} else app.quit()
