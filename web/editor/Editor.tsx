import { fr } from '@blocknote/core/locales'
import { withCollaboration } from '@blocknote/core/yjs'
import { BlockNoteView } from '@blocknote/mantine'
import { SuggestionMenuController, useCreateBlockNote } from '@blocknote/react'
import '@blocknote/core/style.css'
import '@blocknote/mantine/style.css'
import './editor.css'
import { memo, useCallback, useEffect, useImperativeHandle } from 'react'
import type { Ref } from 'react'
import type { XmlFragment } from 'yjs'
import { fold } from '../../shared/normalize.ts'
import type { PageMeta } from '../../shared/types.ts'
import { api } from '../api.ts'
import { useHash } from '../router.ts'
import { useShownTheme } from '../theme.ts'
import { PageIcon, pageTitle } from '../ui/PageLabel.tsx'
import { useNotify } from '../ui/Toast.tsx'
import { editorSchema } from './PageLink.tsx'

export type EditorHandle = { focusStart: () => void }

const LINK_CHOICES = 10

function matchingPages(pages: Iterable<PageMeta>, query: string): PageMeta[] {
  const wanted = fold(query.trim())
  const found = [...pages].map((page) => ({ page, at: fold(pageTitle(page)).indexOf(wanted) })).filter(({ at }) => at >= 0)
  return found.sort((a, b) => a.at - b.at).slice(0, LINK_CHOICES).map(({ page }) => page)
}

type Props = {
  pageId: string
  /** Partie du document partagé que l'éditeur affiche et modifie directement. */
  content: XmlFragment
  pages: ReadonlyMap<string, PageMeta>
  ref: Ref<EditorHandle>
}

export const Editor = memo(function Editor({ pageId, content, pages, ref }: Props) {
  const theme = useShownTheme()
  const notify = useNotify()
  const hash = useHash()
  const editor = useCreateBlockNote(withCollaboration({
    schema: editorSchema,
    dictionary: { ...fr, placeholders: { ...fr.placeholders, default: 'Écrivez, « / » pour un bloc, « @ » pour une page' } },
    collaboration: { fragment: content, user: { name: '', color: 'transparent' } },
    domAttributes: { editor: { 'aria-label': 'Contenu de la page' } },
    async uploadFile(file) {
      try {
        return (await api.upload(file)).url
      } catch (error) {
        notify({ error })
        throw error
      }
    },
  }))

  useImperativeHandle(ref, () => ({
    focusStart() {
      const first = editor.document[0]
      if (first) editor.setTextCursorPosition(first, 'start')
      editor.focus()
    },
  }), [editor])

  useEffect(() => {
    if (!hash) return
    // Le contenu est dessiné par l'éditeur après le montage du composant.
    const frame = requestAnimationFrame(() => {
      const block = document.querySelector(`.bn-editor [data-id="${CSS.escape(hash)}"]`)
      block?.scrollIntoView({ block: 'center' })
      block?.animate([{ backgroundColor: 'var(--mark)' }, { backgroundColor: 'transparent' }], { duration: 1600 })
    })
    return () => cancelAnimationFrame(frame)
  }, [hash])

  const getPages = useCallback(async (query: string) => matchingPages(pages.values(), query).filter((page) => page.id !== pageId).map((page) => ({
    title: pageTitle(page),
    icon: <PageIcon icon={page.icon} />,
    onItemClick: () => editor.insertInlineContent([{ type: 'pageLink', props: { pageId: page.id } }, ' ']),
  })), [editor, pages, pageId])

  return (
    <BlockNoteView editor={editor} theme={theme}>
      <SuggestionMenuController triggerCharacter="@" getItems={getPages} />
    </BlockNoteView>
  )
})
