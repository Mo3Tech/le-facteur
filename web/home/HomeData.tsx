import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { HomeData, PageMeta, PagePatch } from '../../shared/types.ts'
import { api } from '../api.ts'
import { navigate } from '../router.ts'
import { useNotify } from '../ui/Toast.tsx'

type HomeState = {
  data: HomeData | null
  error: unknown
  reload: () => Promise<void>
  createPage: (parentId?: string) => Promise<void>
  byId: ReadonlyMap<string, PageMeta>
  /** Reflète une modification locale sans attendre le serveur. */
  patchPage: (id: string, patch: PagePatch) => void
}

const Context = createContext<HomeState | null>(null)

/** Arbre et listes partagés par l'accueil, le panneau latéral et les menus. */
export function HomeProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<HomeData | null>(null)
  const [error, setError] = useState<unknown>(null)
  const notify = useNotify()

  const reload = useCallback(async () => {
    setError(null)
    try {
      setData(await api.home())
    } catch (reason) {
      setError(reason)
    }
  }, [])

  const createPage = useCallback(async (parentId?: string) => {
    try {
      const page = await api.createPage({ parentId })
      navigate(`/p/${page.id}`)
      await reload()
    } catch (reason) {
      notify({ error: reason })
    }
  }, [reload, notify])

  const patchPage = useCallback((id: string, { title, icon, favorite }: PagePatch) => setData((current) => {
    if (!current) return current
    const apply = (page: PageMeta): PageMeta => page.id !== id ? page
      : { ...page, title: title ?? page.title, icon: icon === undefined ? page.icon : icon, favorite: favorite ?? page.favorite }
    const tree = current.tree.map(apply)
    return { recents: current.recents.map(apply), favorites: tree.filter((page) => page.favorite), tree }
  }), [])

  useEffect(() => {
    void reload()
    // De retour sur l'app après l'avoir quittée, les listes peuvent avoir changé sur un autre appareil.
    const onVisible = () => { if (document.visibilityState === 'visible') void reload() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])

  const byId = useMemo(() => new Map(data?.tree.map((page) => [page.id, page])), [data])
  const value = useMemo(() => ({ data, error, reload, createPage, byId, patchPage }), [data, error, reload, createPage, byId, patchPage])
  return <Context value={value}>{children}</Context>
}

export function useHome(): HomeState {
  const value = useContext(Context)
  if (!value) throw new Error('useHome exige HomeProvider')
  return value
}
