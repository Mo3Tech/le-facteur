import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { Session } from '../shared/types.ts'
import { api, SESSION_CLOSED } from './api.ts'
import { desktop } from './desktop.ts'
import { HomeProvider } from './home/HomeData.tsx'
import { Home } from './home/Home.tsx'
import { Login } from './login/Login.tsx'
import { navigate, usePath } from './router.ts'
import { SearchView } from './search/SearchView.tsx'
import { SettingsView } from './settings/SettingsView.tsx'
import { EmptyState, ErrorState, Skeleton } from './ui/states.tsx'
import { ToastProvider } from './ui/Toast.tsx'

// L'éditeur pèse bien plus que le reste : l'accueil s'affiche sans l'attendre.
const PageView = lazy(() => import('./editor/PageView.tsx'))

function Screen({ path }: { path: string }) {
  if (path === '/') return <EmptyState title="Choisissez une page"><p>Ou appuyez sur Ctrl K pour chercher.</p></EmptyState>
  if (path === '/search') return <SearchView />
  if (path === '/settings') return <SettingsView />
  const pageId = /^\/p\/([^/]+)$/.exec(path)?.[1]
  if (pageId) return <Suspense fallback={<Skeleton />}><PageView key={pageId} id={pageId} /></Suspense>
  return <EmptyState title="Page introuvable" />
}

const Terminal = lazy(() => import('./terminal/Terminal.tsx'))

function useSearchShortcut() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      // Avec du texte sélectionné, l'éditeur utilise ce raccourci pour créer un lien.
      const inEditor = (event.target as Element).closest?.('.bn-editor') && !getSelection()?.isCollapsed
      if (inEditor || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      if (location.pathname !== '/search') navigate('/search')
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}

function Wiki() {
  const path = usePath()
  useSearchShortcut()
  // Une fois ouvert, le terminal reste en vie quand on le masque : ses commandes continuent.
  const [terminal, setTerminal] = useState<'closed' | 'hidden' | 'open'>('closed')
  const toggleTerminal = useCallback(() => setTerminal((state) => state === 'open' ? 'hidden' : 'open'), [])
  useEffect(() => {
    if (!desktop) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Backquote' || !event.ctrlKey) return
      event.preventDefault()
      toggleTerminal()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleTerminal])
  return (
    <ToastProvider>
      <HomeProvider>
        <div className="shell" data-screen={path === '/' ? 'home' : 'content'}>
          <Home onToggleTerminal={desktop && toggleTerminal} />
          <div className="workspace">
            <main className="content"><Screen path={path} /></main>
            {desktop && terminal !== 'closed' && (
              <Suspense>
                <Terminal bridge={desktop.terminal} hidden={terminal === 'hidden'} onHide={toggleTerminal} onExit={() => setTerminal('closed')} />
              </Suspense>
            )}
          </div>
        </div>
      </HomeProvider>
    </ToastProvider>
  )
}

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [error, setError] = useState<unknown>(null)
  const check = useCallback(() => {
    setError(null)
    api.session().then(setSession, setError)
  }, [])

  useEffect(() => {
    check()
    window.addEventListener(SESSION_CLOSED, check)
    return () => window.removeEventListener(SESSION_CLOSED, check)
  }, [check])

  if (error) return <ErrorState error={error} onRetry={check} />
  if (!session) return <Skeleton />
  return session.authenticated ? <Wiki /> : <Login session={session} onDone={check} />
}
