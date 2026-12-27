import { Mail } from 'lucide-react'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import type { Session } from '../../shared/types.ts'
import { api, errorMessage } from '../api.ts'
import { Button } from '../ui/controls.tsx'

const MIN_LENGTH = 12

export function Login({ session, onDone }: { session: Session; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const creating = !session.configured

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    if (creating && password.length < MIN_LENGTH) return setError(`Choisissez au moins ${MIN_LENGTH} caractères.`)
    setBusy(true)
    setError(null)
    try {
      await (creating ? api.setup(password) : api.login(password))
      onDone()
    } catch (reason) {
      setError(errorMessage(reason))
      setBusy(false)
    }
  }

  return (
    <main className="login">
      <Mail className="empty-mark" size={48} strokeWidth={1.5} aria-hidden />
      <h1>Le Facteur</h1>
      {creating && !session.canSetup ? (
        <p>Ce wiki n’a pas encore de mot de passe. Ouvrez-le d’abord sur le PC pour le créer.</p>
      ) : (
        <form onSubmit={(event) => void submit(event)} noValidate>
          {creating && <p>Choisissez le mot de passe de votre wiki. Il ne peut pas être récupéré : gardez-le dans votre gestionnaire.</p>}
          <label className="field">
            Mot de passe
            <input type="password" name="password" autoFocus value={password}
              autoComplete={creating ? 'new-password' : 'current-password'}
              aria-invalid={error !== null} aria-describedby={error ? 'login-error' : undefined}
              onChange={(event) => setPassword(event.target.value)} />
          </label>
          {error && <p id="login-error" className="field-error" role="alert">{error}</p>}
          <Button type="submit" kind="primary" disabled={busy || !password}>{creating ? 'Créer mon wiki' : 'Ouvrir'}</Button>
        </form>
      )}
    </main>
  )
}
