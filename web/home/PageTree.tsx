import { ChevronRight, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { PageMeta } from '../../shared/types.ts'
import { usePath } from '../router.ts'
import { stored } from '../storage.ts'
import { IconButton, Link } from '../ui/controls.tsx'
import { PageLabel, pageTitle } from '../ui/PageLabel.tsx'
import { useHome } from './HomeData.tsx'

const openPages = stored<string[]>('tree:open', [])
/** Au-delà, l'indentation ne laisserait plus de place au titre sur un téléphone. */
const MAX_INDENT = 6

export function PageTree({ pages }: { pages: PageMeta[] }) {
  const [open, setOpen] = useState(() => new Set(openPages.get()))
  const children = useMemo(() => Map.groupBy(pages, (page) => page.parentId), [pages])
  const { createPage } = useHome()
  const path = usePath()

  const setPageOpen = (id: string, value: boolean) => {
    const next = new Set(open)
    if (value) next.add(id)
    else next.delete(id)
    openPages.set([...next])
    setOpen(next)
  }

  const renderLevel = (parentId: string | null, depth: number) => (
    <ul className="list">
      {(children.get(parentId) ?? []).map((page) => {
        const isOpen = open.has(page.id)
        const hasChildren = children.has(page.id)
        return (
          <li key={page.id}>
            <div className="row" style={{ paddingInlineStart: `calc(var(--s4) * ${Math.min(depth, MAX_INDENT)})` }}>
              {hasChildren
                ? <IconButton icon={ChevronRight} className={isOpen ? 'turned' : ''} aria-expanded={isOpen}
                    label={`${isOpen ? 'Replier' : 'Déplier'} ${pageTitle(page)}`} onClick={() => setPageOpen(page.id, !isOpen)} />
                : <span className="icon-space" />}
              <Link to={`/p/${page.id}`} className="row-link" aria-current={path === `/p/${page.id}` ? 'page' : undefined}>
                <PageLabel page={page} />
              </Link>
              <IconButton icon={Plus} label={`Ajouter une page dans ${pageTitle(page)}`}
                onClick={() => { setPageOpen(page.id, true); void createPage(page.id) }} />
            </div>
            {hasChildren && isOpen && renderLevel(page.id, depth + 1)}
          </li>
        )
      })}
    </ul>
  )
  return renderLevel(null, 0)
}
