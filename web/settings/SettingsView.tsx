import { ArrowLeft, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { BackupStatus, ImportReport, PageMeta } from '../../shared/types.ts'
import { api } from '../api.ts'
import { useHome } from '../home/HomeData.tsx'
import { goBack } from '../router.ts'
import { getTheme, setTheme } from '../theme.ts'
import type { ThemeChoice } from '../theme.ts'
import { Button, IconButton } from '../ui/controls.tsx'
import { Dialog } from '../ui/Dialog.tsx'
import { PageLabel, pageTitle } from '../ui/PageLabel.tsx'
import { ErrorState } from '../ui/states.tsx'
import { useNotify } from '../ui/Toast.tsx'
import './settings.css'

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'Comme Windows' }, { value: 'light', label: 'Clair' }, { value: 'dark', label: 'Sombre' },
]
const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`

function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="card" aria-label={title}><h2>{title}</h2>{children}</section>
}

function ThemeCard() {
  const [theme, setChoice] = useState(getTheme)
  return (
    <Card title="Apparence">
      <fieldset className="choices">
        <legend className="visually-hidden">Thème</legend>
        {THEMES.map(({ value, label }) => (
          <label key={value} className="choice">
            <input type="radio" name="theme" checked={theme === value} onChange={() => { setTheme(value); setChoice(value) }} /> {label}
          </label>
        ))}
      </fieldset>
    </Card>
  )
}

function BackupCard() {
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback((request: Promise<BackupStatus>) => {
    setBusy(true)
    setError(null)
    request.then(setStatus, setError).finally(() => setBusy(false))
  }, [])
  useEffect(() => load(api.backup()), [load])
  return (
    <Card title="Sauvegardes">
      <p>{status?.last ? `Dernière sauvegarde : ${new Date(`${status.last}T12:00`).toLocaleDateString('fr-CA', { dateStyle: 'long' })}` : 'Aucune sauvegarde'}</p>
      {status && <p className="hint path">{status.folder}</p>}
      {status?.error && <p className="field-error">Dernier essai raté : {status.error}</p>}
      <p className="hint">Une copie par jour, 14 jours gardés. Copiez ce dossier sur un autre disque pour survivre à une panne du PC.</p>
      {error !== null && <ErrorState error={error} onRetry={() => load(api.backup())} />}
      <div><Button disabled={busy} onClick={() => load(api.runBackup())}>Sauvegarder maintenant</Button></div>
    </Card>
  )
}

function Report({ report }: { report: ImportReport }) {
  return (
    <div role="status">
      <p><strong>{plural(report.pages, 'page importée', 'pages importées')}, {plural(report.images, 'image', 'images')}</strong></p>
      {report.skipped.length > 0 && (
        <details>
          <summary>{plural(report.skipped.length, 'fichier non repris', 'fichiers non repris')}</summary>
          <ul className="skipped">{report.skipped.map(({ path, reason }) => <li key={path}><span className="path">{path}</span> : {reason}</li>)}</ul>
        </details>
      )}
    </div>
  )
}

function TransferCard() {
  const { reload } = useHome()
  const [report, setReport] = useState<ImportReport | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const send = async (file: File) => {
    setBusy(true)
    setError(null)
    setReport(null)
    try {
      setReport(await api.importZip(file))
      await reload()
    } catch (reason) {
      setError(reason)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="Import et export">
      <p className="hint">Dans Notion : Exporter, format « Markdown & CSV », sous-pages incluses. Vos pages actuelles ne changent pas.</p>
      <div className="card-actions">
        <label className="button file-button" aria-disabled={busy}>
          {busy ? 'Import en cours…' : 'Importer un fichier ZIP'}
          <input type="file" accept=".zip,application/zip" disabled={busy} aria-label="Importer un fichier ZIP"
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void send(file) }} />
        </label>
        <a className="button" href="/api/export" download>Exporter en Markdown</a>
      </div>
      {report && <Report report={report} />}
      {error !== null && <ErrorState error={error} onRetry={() => setError(null)} />}
    </Card>
  )
}

function TrashCard() {
  const { reload } = useHome()
  const notify = useNotify()
  const [pages, setPages] = useState<PageMeta[] | null>(null)
  const [asking, setAsking] = useState(false)
  const load = useCallback(async () => setPages(await api.trash()), [])
  const attempt = useCallback(async (action: () => Promise<unknown>) => {
    try {
      await action()
      await load()
    } catch (error) {
      notify({ error })
    }
  }, [load, notify])
  useEffect(() => { void attempt(async () => {}) }, [attempt])
  return (
    <Card title="Corbeille">
      {pages?.length === 0 && <p>La corbeille est vide.</p>}
      {pages && pages.length > 0 && (
        <>
          <p className="hint">Les pages sont supprimées après 30 jours.</p>
          <ul className="list">
            {pages.map((page) => (
              <li key={page.id} className="row trash-row">
                <PageLabel page={page} />
                <IconButton icon={RotateCcw} label={`Restaurer ${pageTitle(page)}`} onClick={() => void attempt(async () => { await api.restorePage(page.id); await reload() })} />
              </li>
            ))}
          </ul>
          <div><Button kind="danger" onClick={() => setAsking(true)}>Vider la corbeille</Button></div>
        </>
      )}
      {asking && (
        <Dialog title="Vider la corbeille ?" onClose={() => setAsking(false)}>
          <p>Ces pages et leurs sous-pages seront supprimées définitivement.</p>
          <div className="dialog-actions">
            <Button onClick={() => setAsking(false)}>Annuler</Button>
            <Button kind="danger" onClick={() => { setAsking(false); void attempt(api.emptyTrash) }}>Supprimer définitivement</Button>
          </div>
        </Dialog>
      )}
    </Card>
  )
}

export function SettingsView() {
  return (
    <div className="settings">
      <header className="page-bar glass-bar">
        <IconButton icon={ArrowLeft} label="Retour" onClick={goBack} />
        <h1>Réglages</h1>
      </header>
      <ThemeCard /><BackupCard /><TransferCard /><TrashCard />
    </div>
  )
}
