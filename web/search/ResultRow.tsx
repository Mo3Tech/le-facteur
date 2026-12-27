import { useEffect, useRef } from 'react'
import type { MouseEvent } from 'react'
import type { Hit } from '../../shared/types.ts'
import { PageIcon, pageTitle } from '../ui/PageLabel.tsx'

export const hitAddress = (hit: Hit): string => `/p/${hit.pageId}${hit.blockId ? `#${encodeURIComponent(hit.blockId)}` : ''}`

export function ResultRow({ hit, id, active, onOpen }: { hit: Hit; id: string; active: boolean; onOpen: () => void }) {
  const ref = useRef<HTMLAnchorElement>(null)
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: 'nearest' }) }, [active])
  const onClick = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onOpen()
  }
  return (
    <a ref={ref} id={id} role="option" aria-selected={active} tabIndex={-1} href={hitAddress(hit)} className="result" onClick={onClick}>
      <PageIcon icon={hit.icon} />
      <span className="result-text">
        <span className="result-title ellipsis">{pageTitle(hit)}</span>
        {hit.path.length > 0 && <span className="result-path ellipsis">{hit.path.join(' / ')}</span>}
        {hit.snippet.length > 0 && (
          <span className="result-snippet">
            {hit.snippet.map((part, i) => part.match ? <mark key={i}>{part.text}</mark> : part.text)}
          </span>
        )}
      </span>
    </a>
  )
}
