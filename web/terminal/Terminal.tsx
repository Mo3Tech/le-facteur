import { FitAddon } from '@xterm/addon-fit'
import { Terminal as Xterm } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { RotateCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DesktopBridge } from '../../shared/types.ts'
import { useShownTheme } from '../theme.ts'
import { IconButton } from '../ui/controls.tsx'
import { ErrorState } from '../ui/states.tsx'
import './terminal.css'

function colors(): Xterm['options']['theme'] {
  const style = getComputedStyle(document.documentElement)
  const value = (name: string) => style.getPropertyValue(name).trim()
  // Transparent, mais de la teinte du panneau : xterm s'en sert pour corriger les contrastes.
  return { background: `${value('--panel')}00`, foreground: value('--ink'), cursor: value('--accent'), selectionBackground: value('--selection') }
}

type Props = { bridge: DesktopBridge['terminal']; hidden: boolean; onHide: () => void; onExit: () => void }

export default function Terminal({ bridge, hidden, onHide, onExit }: Props) {
  const screen = useRef<HTMLDivElement>(null)
  const terminal = useRef<Xterm | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [run, setRun] = useState(0)
  const theme = useShownTheme()
  const exit = useRef(onExit)
  exit.current = onExit

  useEffect(() => {
    // Les contrastes des couleurs ANSI sont corrigés selon le fond, sinon le jaune disparaît en thème clair.
    const term = new Xterm({ allowTransparency: true, cursorBlink: true, fontFamily: 'Cascadia Mono, Consolas, monospace', fontSize: 14, minimumContrastRatio: 4.5, theme: colors(), scrollback: 5000 })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(screen.current!)
    fit.fit()
    terminal.current = term
    // Ctrl+` masque le panneau et Ctrl+K ouvre la recherche : PowerShell ne doit pas les recevoir.
    term.attachCustomKeyEventHandler((event) => !(event.ctrlKey && (event.code === 'Backquote' || event.key === 'k')))
    const stops = [
      bridge.onData((data) => term.write(data)),
      bridge.onExit(() => exit.current()),
    ]
    term.onData(bridge.input)
    term.onResize(({ cols, rows }) => bridge.resize(cols, rows))
    const observer = new ResizeObserver(() => { if (screen.current?.offsetHeight) fit.fit() })
    observer.observe(screen.current!)
    bridge.start(term.cols, term.rows).then(() => term.focus(), setError)
    return () => {
      observer.disconnect()
      stops.forEach((stop) => stop())
      term.dispose()
    }
  }, [bridge, run])

  useEffect(() => { if (terminal.current) terminal.current.options.theme = colors() }, [theme])
  useEffect(() => { if (!hidden) terminal.current?.focus() }, [hidden])

  return (
    <section className="terminal-panel" aria-label="Terminal PowerShell" hidden={hidden}>
      <header className="terminal-head">
        <h2>PowerShell</h2>
        <IconButton icon={RotateCw} label="Redémarrer PowerShell" onClick={() => { setError(null); setRun((n) => n + 1) }} />
        <IconButton icon={X} label="Masquer le terminal (Ctrl + `)" onClick={onHide} />
      </header>
      {error !== null && <ErrorState error={error} onRetry={() => { setError(null); setRun((n) => n + 1) }} />}
      <div ref={screen} className="terminal-screen" />
    </section>
  )
}
