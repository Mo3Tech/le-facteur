import { useEffect, useState } from 'react'
import type { SearchResult } from '../../shared/types.ts'
import { api } from '../api.ts'

type Answer = { query: string; exact: boolean; result: SearchResult }

/** Une recherche par frappe. La précédente est annulée : une réponse périmée ne peut plus s'afficher. */
export function useSearch(query: string, exact: boolean) {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setError(null)
    if (!query) {
      setAnswer(null)
      return
    }
    const abort = new AbortController()
    api.search(query, exact, abort.signal).then(
      (result) => { if (!abort.signal.aborted) setAnswer({ query, exact, result }) },
      (reason: unknown) => { if (!abort.signal.aborted) setError(reason) },
    )
    return () => abort.abort()
  }, [query, exact, attempt])

  return {
    /** Dernière réponse reçue : gardée à l'écran pendant la recherche suivante. */
    result: answer?.result ?? null,
    isCurrent: answer?.query === query && answer.exact === exact,
    error,
    retry: () => setAttempt((n) => n + 1),
  }
}
