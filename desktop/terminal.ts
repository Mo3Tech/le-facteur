import { homedir } from 'node:os'

import type { WebContents } from 'electron'
import { spawn } from 'node-pty'
import type { IPty } from 'node-pty'
import { ORIGIN } from './protocol.ts'

// PowerShell 7 si présent, sinon celui de Windows. Le profil de la personne est chargé, comme dans son terminal.
const SHELLS = ['pwsh.exe', 'powershell.exe']

const isSize = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 2 && Number(value) <= 1000

function startShell(cols: number, rows: number): IPty {
  let failure: unknown
  for (const shell of SHELLS) {
    try {
      return spawn(shell, ['-NoLogo'], { name: 'xterm-256color', cols, rows, cwd: homedir() })
    } catch (error) {
      failure = error
    }
  }
  throw failure
}

/** Un PowerShell par fenêtre. Seule la page de l'application peut le commander. */
export function connectTerminal(page: WebContents): void {
  let shell: IPty | null = null
  const handle = (channel: string, run: (...args: unknown[]) => void) => {
    page.ipc.handle(channel, (event, ...args: unknown[]) => {
      if (event.senderFrame?.origin !== ORIGIN) throw new Error('Origine refusée')
      run(...args)
    })
  }
  const stop = () => {
    shell?.kill()
    shell = null
  }

  handle('terminal:start', (cols, rows) => {
    if (!isSize(cols) || !isSize(rows)) throw new Error('Taille invalide')
    stop()
    const started = startShell(cols, rows)
    shell = started
    started.onData((data) => { if (!page.isDestroyed()) page.send('terminal:data', data) })
    started.onExit(() => {
      if (shell !== started) return
      shell = null
      if (!page.isDestroyed()) page.send('terminal:exit')
    })
  })
  handle('terminal:input', (data) => { if (typeof data === 'string') shell?.write(data) })
  handle('terminal:resize', (cols, rows) => { if (isSize(cols) && isSize(rows)) shell?.resize(cols, rows) })
  page.once('destroyed', stop)
  // Un rechargement perd l'affichage : garder l'ancien shell laisserait des commandes tourner sans témoin.
  page.on('did-start-navigation', (details) => { if (details.isMainFrame && !details.isSameDocument) stop() })
}

