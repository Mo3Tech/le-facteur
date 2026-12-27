import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { Session } from '../shared/types.ts'
import { api, SESSION_CLOSED } from './api.ts'
import { HomeProvider } from './home/HomeData.tsx'
import { Home } from './home/Home.tsx'
import { Login } from './login/Login.tsx'
import { usePath } from './router.ts'
import { EmptyState, ErrorState, Skeleton } from './ui/states.tsx'
import { ToastProvider } from './ui/Toast.tsx'

// L'éditeur pèse bien plus que le reste : l'accueil s'affiche sans l'attendre.
const PageView = lazy(() => import('./editor/PageView.tsx'))

function Screen({ path }: { path: string }) {
  if (path === '/') return <EmptyState title="Choisissez une page"><p>Ou appuyez sur Ctrl K pour chercher.</p></EmptyState>
  const pageId = /^\/p\/([^/]+)$/.exec(path)?.[1]
  if (pageId) return <Suspense fallback={<Skeleton />}><PageView key={pageId} id={pageId} /></Suspense>
  return <EmptyState title="Page introuvable" />
}

function Wiki() {
  const path = usePath()
  return (
    <ToastProvider>
      <HomeProvider>
        <div className="shell" data-screen={path === '/' ? 'home' : 'content'}>
          <Home />
          <main className="content"><Screen path={path} /></main>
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
