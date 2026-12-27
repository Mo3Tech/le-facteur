import type { PageRef } from '../shared/types.ts'
import type { Db } from './db.ts'

/** Chemin de la racine jusqu'à la page, celle-ci comprise. */
export function lineage(db: Db, pageId: string): PageRef[] {
  return db.all<PageRef>(
    `WITH RECURSIVE up(id, parent_id, title, icon, depth) AS (
       SELECT id, parent_id, title, icon, 0 FROM pages WHERE id = ?
       UNION ALL SELECT p.id, p.parent_id, p.title, p.icon, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id
     ) SELECT id, title, icon FROM up ORDER BY depth DESC`, pageId,
  )
}
