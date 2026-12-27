import type { LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { IconButton } from './controls.tsx'

export type MenuItem = { icon: LucideIcon; label: string; danger?: boolean; run: () => void }

const STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 }

export function Menu({ icon, label, items }: { icon: LucideIcon; label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const buttons = () => [...root.current!.querySelectorAll<HTMLElement>('[role=menuitem]')]

  useEffect(() => {
    if (!open) return
    buttons()[0]?.focus()
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  const close = () => {
    setOpen(false)
    root.current?.querySelector('button')?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') close()
    if (event.key === 'Tab') setOpen(false)
    const step = STEP[event.key]
    if (!step || !open) return
    event.preventDefault()
    const all = buttons()
    all.at((all.indexOf(document.activeElement as HTMLElement) + step) % all.length)?.focus()
  }

  return (
    <div className="menu" ref={root} onKeyDown={onKeyDown}>
      <IconButton icon={icon} label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="menu-list" role="menu" aria-label={label}>
          {items.map(({ icon: Icon, label: text, danger, run }) => (
            <button key={text} type="button" role="menuitem" className={danger ? 'menu-item danger' : 'menu-item'}
              onClick={() => { close(); run() }}>
              <Icon size={18} aria-hidden /> {text}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
