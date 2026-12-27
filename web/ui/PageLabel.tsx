import { FileText } from 'lucide-react'

export const pageTitle = (page: { title: string }): string => page.title.trim() || 'Sans titre'

export function PageIcon({ icon }: { icon: string | null }) {
  return <span className="page-icon" aria-hidden>{icon ?? <FileText size={18} />}</span>
}

export function PageLabel({ page }: { page: { title: string; icon: string | null } }) {
  return (
    <>
      <PageIcon icon={page.icon} />
      <span className="ellipsis">{pageTitle(page)}</span>
    </>
  )
}
