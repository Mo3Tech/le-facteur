import { ArrowLeft, Ellipsis, FolderInput, Plus, Star, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Block, PageMeta, PagePatch, PageView as PageData } from '../../shared/types.ts'
import { api, ApiError, errorMessage } from '../api.ts'
import { useHome } from '../home/HomeData.tsx'
import { navigate } from '../router.ts'
import { Button, IconButton, Link } from '../ui/controls.tsx'
import { Dialog } from '../ui/Dialog.tsx'
import { Menu } from '../ui/Menu.tsx'
import { PageIcon, PageLabel, pageTitle } from '../ui/PageLabel.tsx'
import { Section } from '../ui/Section.tsx'
import { EmptyState, ErrorState, Skeleton } from '../ui/states.tsx'
import { useNotify } from '../ui/Toast.tsx'
import { ConflictDialog, VersionPreview } from './ConflictDialog.tsx'
import type { Version } from './ConflictDialog.tsx'
import { Editor } from './Editor.tsx'
import type { EditorHandle } from './Editor.tsx'
import { IconDialog, MoveDialog } from './pageDialogs.tsx'
import { conflictOf, useAutosave, whenSaved } from './useAutosave.ts'
import type { Autosave, SaveState } from './useAutosave.ts'

const STATUS: Record<SaveState['status'], string> = {
  saved: 'Enregistré', dirty: 'Enregistrement…', saving: 'Enregistrement…', offline: 'Non enregistré', conflict: 'Non enregistré',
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

function PageEditor({ page, autosave, state, onReload }: { page: PageData; autosave: Autosave; state: SaveState; onReload: () => void }) {
  const { data, byId, patchPage, reload, createPage } = useHome()
  const notify = useNotify()
  const editor = useRef<EditorHandle>(null)
  const [meta, setMeta] = useState({ title: page.title, icon: page.icon, favorite: page.favorite })
  const blocks = useRef<Block[]>(page.blocks)
  const [dialog, setDialog] = useState<'icon' | 'move' | null>(null)
  const [busy, setBusy] = useState(false)

  const changeMeta = (patch: Omit<PagePatch, 'blocks'>) => {
    setMeta((current) => ({ ...current, ...patch }))
    patchPage(page.id, patch)
    autosave.change(patch)
  }
  const changeBlocks = useCallback((next: Block[]) => {
    blocks.current = next
    autosave.change({ blocks: next })
  }, [autosave])

  useEffect(() => {
    // Au retour sur l'app, reprend la version d'un autre appareil avant qu'une frappe ne crée un conflit.
    const onVisible = async () => {
      if (document.visibilityState !== 'visible' || autosave.state().status !== 'saved') return
      const latest = await api.getPage(page.id).catch(() => null)
      if (latest && latest.revision > autosave.revision() && autosave.state().status === 'saved') onReload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [autosave, page.id, onReload])

  const attempt = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      notify({ error })
    } finally {
      setBusy(false)
    }
  }

  const theirs = state.status === 'conflict' ? conflictOf(state.error) : undefined
  const mine: Version = { title: meta.title, icon: meta.icon, blocks: blocks.current }
  const resolve = (choice: 'mine' | 'theirs') => attempt(async () => {
    const copied = choice === 'mine' ? theirs! : mine
    await api.createPage({
      parentId: page.parentId ?? undefined,
      title: `${pageTitle(copied)} (autre version)`,
      icon: copied.icon ?? undefined,
      blocks: copied.blocks,
    })
    if (choice === 'mine') {
      // La version entière, sinon les champs non modifiés ici resteraient ceux de l'autre appareil.
      autosave.change(mine)
      autosave.keepMine(theirs!.revision)
    } else {
      autosave.dropMine()
      onReload()
    }
    await reload()
  })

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
      <Editor ref={editor} pageId={page.id} blocks={page.blocks} pages={byId} onChange={changeBlocks} />
      <footer className="page-foot">
        <Section id="children" title="Sous-pages" action={<IconButton icon={Plus} label="Nouvelle sous-page" onClick={() => void createPage(page.id)} />}>
          {children.length ? <PageLinks pages={children} /> : <p className="hint">Aucune sous-page</p>}
        </Section>
        {page.backlinks.length > 0 && <Section id="backlinks" title="Pages qui pointent ici"><PageLinks pages={page.backlinks} /></Section>}
      </footer>
      {dialog === 'icon' && <IconDialog icon={meta.icon} onClose={() => setDialog(null)} onPick={(icon) => { setDialog(null); changeMeta({ icon }) }} />}
      {dialog === 'move' && <MoveDialog page={page} byId={byId} onClose={() => setDialog(null)} onPick={(parentId) => void move(parentId)} />}
      {theirs && <ConflictDialog mine={mine} theirs={theirs} busy={busy} onKeep={(choice) => void resolve(choice)} />}
    </article>
  )
}

function LoadedPage({ page, onReload }: { page: PageData; onReload: () => void }) {
  const { autosave, state } = useAutosave(page)
  const [start, setStart] = useState(page)
  const { draft } = state
  if (!draft) return <PageEditor page={start} autosave={autosave} state={state} onReload={onReload} />
  return (
    <Dialog title="Texte non enregistré retrouvé">
      <p>La dernière visite s’est terminée avant l’enregistrement.</p>
      <VersionPreview label="Texte retrouvé" version={{ ...page, ...draft.patch }} />
      <div className="dialog-actions">
        <Button onClick={autosave.dropDraft}>Ignorer ce texte</Button>
        <Button kind="primary" onClick={() => { setStart({ ...page, ...draft.patch }); autosave.resumeDraft() }}>Reprendre ce texte</Button>
      </div>
    </Dialog>
  )
}

export default function PageView({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<{ page: PageData; load: number } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [load, setLoad] = useState(0)
  const { reload } = useHome()
  const again = useCallback(() => setLoad((n) => n + 1), [])

  useEffect(() => {
    const abort = new AbortController()
    setError(null)
    whenSaved(id)
      .then(() => api.getPage(id, abort.signal))
      .then((page) => {
        if (abort.signal.aborted) return
        setLoaded({ page, load })
        void reload()
      })
      .catch((reason: unknown) => { if (!abort.signal.aborted) setError(reason) })
    return () => abort.abort()
  }, [id, load, reload])

  if (error instanceof ApiError && error.status === 404) {
    return <EmptyState title="Page introuvable"><p>Elle a peut-être été supprimée.</p><Button onClick={() => navigate('/')}>Aller à l’accueil</Button></EmptyState>
  }
  if (error) return <ErrorState error={error} onRetry={again} />
  if (loaded?.page.id !== id) return <Skeleton />
  return <LoadedPage key={`${id}:${loaded.load}`} page={loaded.page} onReload={again} />
}
