import { ArrowLeft, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { Hit } from '../../shared/types.ts'
import { goBack, navigate } from '../router.ts'
import { stored } from '../storage.ts'
import { Button, IconButton } from '../ui/controls.tsx'
import { EmptyState, ErrorState } from '../ui/states.tsx'
import { hitAddress, ResultRow } from './ResultRow.tsx'
import { useSearch } from './useSearch.ts'
import './search.css'

const exactChoice = stored('search:exact', false)
const recentQueries = stored<string[]>('search:recent', [])
const MAX_RECENT = 8

export function SearchView() {
  const [query, setQuery] = useState(() => new URLSearchParams(location.search).get('q') ?? '')
  const [exact, setExact] = useState(exactChoice.get)
  const [recent, setRecent] = useState(recentQueries.get)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const openWhenReady = useRef(false)
  const { result, isCurrent, error, retry } = useSearch(query.trim(), exact)

  const hits = result?.hits ?? []
  const near = result?.near?.hits ?? []
  const all = [...hits, ...near]

  const search = (next: string) => {
    openWhenReady.current = false
    setQuery(next)
    setActive(0)
    // Garde la recherche dans l'adresse : « Retour » depuis une page la retrouve.
    navigate(next ? `/search?${new URLSearchParams({ q: next })}` : '/search', { replace: true })
  }
  const open = (hit: Hit) => {
    const text = query.trim()
    recentQueries.set([text, ...recentQueries.get().filter((other) => other !== text)].slice(0, MAX_RECENT))
    navigate(hitAddress(hit))
  }
  const chooseExact = (next: boolean) => {
    exactChoice.set(next)
    setExact(next)
    setActive(0)
    input.current?.focus()
  }

  useEffect(() => {
    if (!isCurrent || !openWhenReady.current) return
    openWhenReady.current = false
    const chosen = all[active] ?? all[0]
    if (chosen) open(chosen)
  })

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') goBack()
    else if (event.key === 'ArrowDown') setActive(Math.min(active + 1, all.length - 1))
    else if (event.key === 'ArrowUp') setActive(Math.max(active - 1, 0))
    else if (event.key === 'Enter') {
      if (!isCurrent) openWhenReady.current = true
      else if (all[active]) open(all[active])
    } else return
    event.preventDefault()
  }

  const row = (hit: Hit, index: number) => (
    <ResultRow key={hit.pageId} hit={hit} id={`result-${index}`} active={index === active} onOpen={() => open(hit)} />
  )
  const count = all.length === 1 ? '1 résultat' : `${all.length} résultats`
  const nothing = isCurrent && !all.length

  return (
    <section className="search" aria-label="Recherche">
      <div className="search-bar glass-bar">
        <IconButton icon={ArrowLeft} label="Fermer la recherche" onClick={goBack} />
        <div className="search-field">
          <Search size={20} aria-hidden />
          <input ref={input} role="combobox" type="text" enterKeyHint="search" autoFocus autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            aria-label="Rechercher dans le wiki" aria-controls="results" aria-expanded={all.length > 0} aria-autocomplete="list"
            aria-activedescendant={all.length ? `result-${active}` : undefined}
            placeholder="Mot, lettres ou &quot;texte exact&quot;" value={query} onChange={(event) => search(event.target.value)} onKeyDown={onKeyDown} />
          {query && <IconButton icon={X} label="Effacer la recherche" onClick={() => { search(''); input.current?.focus() }} />}
          <button type="button" className="exact" aria-label="Respecter majuscules et accents" title="Respecter majuscules et accents"
            aria-pressed={exact} onClick={() => chooseExact(!exact)}>Aa</button>
        </div>
      </div>
      <p className="visually-hidden" role="status">{isCurrent ? count : ''}</p>
      {error !== null && <ErrorState error={error} onRetry={retry} />}
      {all.length > 0 && (
        <div id="results" role="listbox" aria-label="Résultats" className="results" data-stale={!isCurrent}>
          {hits.map(row)}
          {near.length > 0 && (
            <div role="group" aria-labelledby="near-title">
              <h2 id="near-title" className="results-title">Résultats proches</h2>
              {near.map((hit, i) => row(hit, hits.length + i))}
            </div>
          )}
        </div>
      )}
      {nothing && (
        <EmptyState title="Aucun résultat">
          {exact
            ? <><p>Les majuscules et les accents sont respectés.</p><Button onClick={() => chooseExact(false)}>Ignorer majuscules et accents</Button></>
            : <p>Essayez moins de mots, ou seulement quelques lettres.</p>}
        </EmptyState>
      )}
      {!query.trim() && recent.length > 0 && (
        <section className="recent" aria-label="Recherches récentes">
          <h2 className="results-title">Recherches récentes</h2>
          <ul className="recent-list">{recent.map((text) => <li key={text}><Button onClick={() => { search(text); input.current?.focus() }}>{text}</Button></li>)}</ul>
          <Button onClick={() => { recentQueries.set([]); setRecent([]) }}>Oublier ces recherches</Button>
        </section>
      )}
    </section>
  )
}
