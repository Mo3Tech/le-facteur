import { useSyncExternalStore } from 'react'

const CHANGE = 'facteur:navigation'

function subscribe(notify: () => void): () => void {
  window.addEventListener('popstate', notify)
  window.addEventListener(CHANGE, notify)
  return () => {
    window.removeEventListener('popstate', notify)
    window.removeEventListener(CHANGE, notify)
  }
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (options.replace) history.replaceState(history.state, '', to)
  else history.pushState({ inApp: true }, '', to)
  window.dispatchEvent(new Event(CHANGE))
}

/** Écran précédent du wiki, ou l'accueil si l'app s'est ouverte directement ici. */
export function goBack(): void {
  if ((history.state as { inApp?: boolean } | null)?.inApp) history.back()
  else navigate('/')
}

export const usePath = (): string => useSyncExternalStore(subscribe, () => location.pathname)
export const useHash = (): string => useSyncExternalStore(subscribe, () => decodeURIComponent(location.hash.slice(1)))
