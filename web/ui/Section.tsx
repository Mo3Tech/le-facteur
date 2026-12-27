import { ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { stored } from '../storage.ts'

export function Section({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  const saved = stored(`section:${id}`, true)
  const [open, setOpen] = useState(saved.get)
  const contentId = useId()
  const toggle = () => {
    saved.set(!open)
    setOpen(!open)
  }
  return (
    <section className="section" aria-label={title}>
      <div className="section-head">
        <h2>
          <button type="button" className="section-toggle" aria-expanded={open} aria-controls={contentId} onClick={toggle}>
            {title}
            <ChevronDown size={16} aria-hidden />
          </button>
        </h2>
        {action}
      </div>
      <div id={contentId} hidden={!open}>{children}</div>
    </section>
  )
}
