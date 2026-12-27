import { useState } from 'react'
import { fold } from '../../shared/normalize.ts'
import type { PageMeta } from '../../shared/types.ts'
import { Button } from '../ui/controls.tsx'
import { Dialog } from '../ui/Dialog.tsx'
import { PageLabel, pageTitle } from '../ui/PageLabel.tsx'

export function IconDialog({ icon, onPick, onClose }: { icon: string | null; onPick: (icon: string | null) => void; onClose: () => void }) {
  const [value, setValue] = useState(icon ?? '')
  return (
    <Dialog title="Icône de la page" onClose={onClose}>
      <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); onPick(value.trim() || null) }}>
        <label className="field">Émoji
          <input value={value} maxLength={16} autoComplete="off" onChange={(event) => setValue(event.target.value)} />
        </label>
        <div className="dialog-actions">
          {icon && <Button onClick={() => onPick(null)}>Retirer</Button>}
          <Button kind="primary" type="submit">Appliquer</Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Une page ne peut aller ni en elle-même, ni dans sa descendance. */
function destinations(page: { id: string }, byId: ReadonlyMap<string, PageMeta>): PageMeta[] {
  const isInside = (candidate: PageMeta): boolean => {
    for (let at: PageMeta | undefined = candidate; at; at = at.parentId ? byId.get(at.parentId) : undefined) {
      if (at.id === page.id) return true
    }
    return false
  }
  return [...byId.values()].filter((candidate) => !isInside(candidate))
}

export function MoveDialog({ page, byId, onPick, onClose }: {
  page: { id: string }; byId: ReadonlyMap<string, PageMeta>; onPick: (parentId: string | null) => void; onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const shown = destinations(page, byId).filter((candidate) => fold(pageTitle(candidate)).includes(fold(query.trim())))
  return (
    <Dialog title="Déplacer la page" onClose={onClose}>
      <label className="field">Déplacer dans
        <input type="search" value={query} placeholder="Filtrer les pages" onChange={(event) => setQuery(event.target.value)} />
      </label>
      <ul className="list move-list">
        <li><button type="button" className="row-link pick" onClick={() => onPick(null)}>À la racine</button></li>
        {shown.map((candidate) => (
          <li key={candidate.id}>
            <button type="button" className="row-link pick" onClick={() => onPick(candidate.id)}><PageLabel page={candidate} /></button>
          </li>
        ))}
      </ul>
      {!shown.length && <p>Aucune page ne correspond.</p>}
    </Dialog>
  )
}
