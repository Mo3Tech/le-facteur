import { Mail, Plus, Search, Settings, SquarePen, SquareTerminal } from 'lucide-react'
import type { PageMeta } from '../../shared/types.ts'
import { navigate, usePath } from '../router.ts'
import { Button, IconButton, Link } from '../ui/controls.tsx'
import { PageLabel } from '../ui/PageLabel.tsx'
import { Section } from '../ui/Section.tsx'
import { EmptyState, ErrorState, Skeleton } from '../ui/states.tsx'
import { useHome } from './HomeData.tsx'
import { PageTree } from './PageTree.tsx'

function PageList({ pages }: { pages: PageMeta[] }) {
  const path = usePath()
  return (
    <ul className="list">
      {pages.map((page) => (
        <li key={page.id} className="row">
          <Link to={`/p/${page.id}`} className="row-link" aria-current={path === `/p/${page.id}` ? 'page' : undefined}>
            <PageLabel page={page} />
          </Link>
        </li>
      ))}
    </ul>
  )
}

function HomeContent() {
  const { data, error, reload, createPage } = useHome()
  if (!data) return error ? <ErrorState error={error} onRetry={() => void reload()} /> : <Skeleton />
  if (!data.tree.length) {
    return (
      <EmptyState title="Votre wiki est vide">
        <p>Créez une première page, ou importez un export Notion depuis les réglages.</p>
        <Button kind="primary" onClick={() => void createPage()}>Créer une page</Button>
      </EmptyState>
    )
  }
  return (
    <>
      {data.recents.length > 0 && <Section id="recents" title="Récents"><PageList pages={data.recents} /></Section>}
      {data.favorites.length > 0 && <Section id="favorites" title="Favoris"><PageList pages={data.favorites} /></Section>}
      <Section id="pages" title="Pages" action={<IconButton icon={Plus} label="Nouvelle page à la racine" onClick={() => void createPage()} />}>
        <PageTree pages={data.tree} />
      </Section>
    </>
  )
}

export function Home({ onToggleTerminal }: { onToggleTerminal?: () => void }) {
  const { createPage } = useHome()
  return (
    <nav className="home" aria-label="Navigation du wiki">
      <header className="home-head">
        <Link to="/" className="brand"><Mail size={20} aria-hidden /> Le Facteur</Link>
        {onToggleTerminal && <IconButton icon={SquareTerminal} label="Terminal" title="Terminal (Ctrl + `)" onClick={onToggleTerminal} />}
        <IconButton icon={Settings} label="Réglages" onClick={() => navigate('/settings')} />
      </header>
      <div className="home-scroll"><HomeContent /></div>
      <div className="home-bar">
        <button type="button" className="search-pill" onClick={() => navigate('/search')}>
          <Search size={20} aria-hidden /> Rechercher <kbd>Ctrl K</kbd>
        </button>
        <IconButton icon={SquarePen} className="round" label="Nouvelle page" onClick={() => void createPage()} />
      </div>
    </nav>
  )
}
