import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'

/** Sans `onClose`, la touche Échap ne ferme pas : la personne doit choisir. */
export function Dialog({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className="dialog" aria-labelledby={titleId}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onClose?.() } }}
      onCancel={(event) => { event.preventDefault(); onClose?.() }}
      onClick={(event) => { if (event.target === ref.current) onClose?.() }}>
      <div className="dialog-body">
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </dialog>
  )
}
