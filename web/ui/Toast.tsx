import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { errorMessage } from '../api.ts'
import { Button } from './controls.tsx'

type Notice = { message: string; action?: { label: string; run: () => void } } | { error: unknown }

const Context = createContext<(notice: Notice) => void>(() => {})
const VISIBLE_MS = 8000

export const useNotify = () => useContext(Context)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null)
  const notify = useCallback((next: Notice) => setNotice(next), [])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  const action = notice && 'action' in notice ? notice.action : undefined
  return (
    <Context value={notify}>
      {children}
      <div className="toast-area" role={notice && 'error' in notice ? 'alert' : 'status'}>
        {notice && (
          <div className="toast">
            <span>{'error' in notice ? errorMessage(notice.error) : notice.message}</span>
            {action && <Button onClick={() => { setNotice(null); action.run() }}>{action.label}</Button>}
          </div>
        )}
      </div>
    </Context>
  )
}
