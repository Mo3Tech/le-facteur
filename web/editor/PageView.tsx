import { ArrowLeft, Ellipsis, FolderInput, Plus, Star, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PageMeta, PageView as PageData } from '../../shared/types.ts'
import { api, ApiError, errorMessage } from '../api.ts'
import { useHome } from '../home/HomeData.tsx'
import { navigate } from '../router.ts'
import { Button, IconButton, Link } from '../ui/controls.tsx'
import { Menu } from '../ui/Menu.tsx'
import { PageIcon, PageLabel, pageTitle } from '../ui/PageLabel.tsx'
import { Section } from '../ui/Section.tsx'
import { EmptyState, ErrorState, Skeleton } from '../ui/states.tsx'
import { useNotify } from '../ui/Toast.tsx'
import { Editor } from './Editor.tsx'
import type { EditorHandle } from './Editor.tsx'
import { IconDialog, MoveDialog } from './pageDialogs.tsx'
import type { SyncState } from './sync.ts'
import { copyDocument, rescueOrphans, usePageDocument, whenSaved } from './usePageDocument.ts'
import type { Meta } from './usePageDocument.ts'

const STATUS: Record<SyncState['status'], string> = {
  saved: 'Enregistré', dirty: 'Enregistrement…', saving: 'Enregistrement…', offline: 'Non enregistré', replaced: 'Non enregistré',
}

function PageLinks({ pages }: { pages: PageMeta[] }) {
  return (
    <ul className="list">
      {pages.map((page) => <li key={page.id} className="row"><Link to={`/p/${page.id}`} className="row-link"><PageLabel page={page} /></Link></li>)}
    </ul>
  )
}

function Breadcrumb({ pageId }: { pageId: string }) {
  const { byId } = useHome()
  const path: PageMeta[] = []
  for (let id = byId.get(pageId)?.parentId; id; id = byId.get(id)?.parentId) {
    const parent = byId.get(id)
    if (parent) path.unshift(parent)
  }
  return (
    <nav className="breadcrumb" aria-label="Fil d’Ariane">
      {path.map((page) => <Link key={page.id} to={`/p/${page.id}`}><span className="ellipsis">{pageTitle(page)}</span></Link>)}
    </nav>
  )
}

function PageEditor({ page, onReplaced }: { page: PageData; onReplaced: () => void }) {
  const { document: shared, state, meta } = usePageDocument(page)
  const { data, byId, patchPage, reload, createPage } = useHome()
  const notify = useNotify()
  const editor = useRef<EditorHandle>(null)
  const [dialog, setDialog] = useState<'icon' | 'move' | null>(null)

  // L'accueil et le panneau suivent aussi un titre changé dans un autre onglet.
  useEffect(() => patchPage(page.id, meta), [patchPage, page.id, meta])

  const isReplaced = state.status === 'replaced'
  useEffect(() => {
    if (!isReplaced) return
    if (!shared.sync.hasUnsaved()) return onReplaced()
    copyDocument(page, shared.doc).then(() => {
      shared.sync.release()
      notify({ message: 'La page a été remplacée. Votre texte est gardé dans une nouvelle page.' })
      onReplaced()
    }, (error: unknown) => notify({ error }))
  }, [isReplaced, page, shared, notify, onReplaced])

  const changeMeta = (patch: Partial<Meta>) => shared.setMeta(patch)

  const attempt = async (action: () => Promise<void>) => {
    try {
      await action()
    } catch (error) {
      notify({ error })
    }
  }

  const move = (parentId: string | null) => attempt(async () => {
    setDialog(null)
    const last = data?.tree.filter((other) => other.parentId === parentId).length ?? 0
    await api.movePage(page.id, parentId, last)
    await reload()
  })

  const remove = () => attempt(async () => {
    const { trashed } = await api.trashPage(page.id)
    navigate('/', { replace: true })
    await reload()
    notify({
      message: trashed.length > 1 ? `${trashed.length} pages dans la corbeille` : 'Page dans la corbeille',
      action: {
        label: 'Annuler',
        run: () => void api.restorePage(page.id).then(async () => { await reload(); navigate(`/p/${page.id}`) }, (error: unknown) => notify({ error })),
      },
    })
  })

  const children = data?.tree.filter((other) => other.parentId === page.id) ?? []
  return (
    <article className="page">
      <header className="page-bar glass-bar">
        <IconButton icon={ArrowLeft} className="page-back" label="Retour" onClick={() => navigate('/')} />
        <Breadcrumb pageId={page.id} />
        <span className="save-status" data-status={state.status} role="status">{STATUS[state.status]}</span>
        <IconButton icon={Star} className={meta.favorite ? 'filled' : ''} label="Favori" aria-pressed={meta.favorite}
          onClick={() => changeMeta({ favorite: !meta.favorite })} />
        <Menu icon={Ellipsis} label="Actions de la page" items={[
          { icon: FolderInput, label: 'Déplacer', run: () => setDialog('move') },
          { icon: Trash2, label: 'Supprimer', danger: true, run: () => void remove() },
        ]} />
      </header>
      {state.status === 'offline' && (
        <p className="page-warning" role="alert">{errorMessage(state.error)} Votre texte est gardé sur cet appareil.</p>
      )}
      <div className="page-head">
        <button type="button" className="page-icon-button" aria-label="Changer l’icône" onClick={() => setDialog('icon')}><PageIcon icon={meta.icon} /></button>
        {/* La copie invisible du titre donne sa hauteur au champ. */}
        <h1 className="page-title" data-value={meta.title}>
          <textarea aria-label="Titre de la page" placeholder="Sans titre" rows={1} maxLength={2000} value={meta.title}
            autoFocus={!page.title && !page.blocks.length}
            onChange={(event) => changeMeta({ title: event.target.value.replace(/\n/g, ' ') })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              editor.current?.focusStart()
            }} />
        </h1>
      </div>
      <Editor ref={editor} pageId={page.id} content={shared.content} pages={byId} />
      <footer className="page-foot">
        <Section id="children" title="Sous-pages" action={<IconButton icon={Plus} label="Nouvelle sous-page" onClick={() => void createPage(page.id)} />}>
          {children.length ? <PageLinks pages={children} /> : <p className="hint">Aucune sous-page</p>}
        </Section>
        {page.backlinks.length > 0 && <Section id="backlinks" title="Pages qui pointent ici"><PageLinks pages={page.backlinks} /></Section>}
      </footer>
      {dialog === 'icon' && <IconDialog icon={meta.icon} onClose={() => setDialog(null)} onPick={(icon) => { setDialog(null); changeMeta({ icon }) }} />}
      {dialog === 'move' && <MoveDialog page={page} byId={byId} onClose={() => setDialog(null)} onPick={(parentId) => void move(parentId)} />}
    </article>
  )
}

export default function PageView({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<{ page: PageData; load: number } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [load, setLoad] = useState(0)
  const { reload } = useHome()
  const notify = useNotify()
  const again = useCallback(() => setLoad((n) => n + 1), [])

  useEffect(() => {
    const abort = new AbortController()
    setError(null)
    whenSaved(id)
      .then(() => api.getPage(id, abort.signal))
      .then(async (page) => {
        if (abort.signal.aborted) return
        if (await rescueOrphans(page)) notify({ message: 'Texte retrouvé, gardé dans une nouvelle page.' })
        if (abort.signal.aborted) return
        setLoaded({ page, load })
        void reload()
      })
      .catch((reason: unknown) => { if (!abort.signal.aborted) setError(reason) })
    return () => abort.abort()
  }, [id, load, reload, notify])

  if (error instanceof ApiError && error.status === 404) {
    return <EmptyState title="Page introuvable"><p>Elle a peut-être été supprimée.</p><Button onClick={() => navigate('/')}>Aller à l’accueil</Button></EmptyState>
  }
  if (error) return <ErrorState error={error} onRetry={again} />
  if (loaded?.page.id !== id) return <Skeleton />
  return <PageEditor key={`${id}:${loaded.load}`} page={loaded.page} onReplaced={again} />
}
