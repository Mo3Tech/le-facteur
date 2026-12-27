import { createReactInlineContentSpec } from '@blocknote/react'
import { FileX } from 'lucide-react'
import { useHome } from '../home/HomeData.tsx'
import { Link } from '../ui/controls.tsx'
import { PageLabel } from '../ui/PageLabel.tsx'
import { buildSchema, pageLinkConfig } from '../../shared/schema.ts'

function PageLink({ pageId }: { pageId: string }) {
  const { data, byId } = useHome()
  const page = byId.get(pageId)
  if (page) return <Link to={`/p/${pageId}`} className="page-link"><PageLabel page={page} /></Link>
  if (!data) return <span className="page-link">…</span>
  return <span className="page-link missing"><FileX size={16} aria-hidden /> Page supprimée</span>
}

export const editorSchema = buildSchema(createReactInlineContentSpec(pageLinkConfig, {
  render: ({ inlineContent }) => <PageLink pageId={inlineContent.props.pageId} />,
  // Rendu hors de l'app lors d'une copie : aucun accès à la liste des pages.
  toExternalHTML: ({ inlineContent }) => <a href={`${location.origin}/p/${inlineContent.props.pageId}`}>{inlineContent.props.pageId}</a>,
}))
