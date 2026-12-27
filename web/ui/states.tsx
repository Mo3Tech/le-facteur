import { Mail } from 'lucide-react'
import type { ReactNode } from 'react'
import { errorMessage } from '../api.ts'
import { Button } from './controls.tsx'

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Mail className="empty-mark" size={48} strokeWidth={1.5} aria-hidden />
      <h2>{title}</h2>
      {children}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="error" role="alert">
      <p>{errorMessage(error)}</p>
      <Button onClick={onRetry}>Réessayer</Button>
    </div>
  )
}

export function Skeleton({ lines = 6 }: { lines?: number }) {
  return (
    <div className="skeleton" role="status" aria-label="Chargement">
      {Array.from({ length: lines }, (_, i) => <span key={i} />)}
    </div>
  )
}
