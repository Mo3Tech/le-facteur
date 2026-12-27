import { randomUUID } from 'node:crypto'
import type { Block, Page, PageMeta, PagePatch, PageRef } from '../shared/types.ts'
import { lineage } from './ancestors.ts'
import { linkedPageIds } from '../shared/blocks.ts'
import type { Db } from './db.ts'

export class NotFoundError extends Error {}
export class CycleError extends Error {}

type MetaRow = {
  id: string; parent_id: string | null; title: string; icon: string | null
  favorite: number; position: number; updated_at: number; opened_at: number | null
}
type PageRow = MetaRow & { blocks: string; revision: number }

const META = 'id, parent_id, title, icon, favorite, position, updated_at, opened_at'

const toMeta = (r: MetaRow): PageMeta => ({
  id: r.id, parentId: r.parent_id, title: r.title, icon: r.icon, favorite: r.favorite === 1,
  position: r.position, updatedAt: r.updated_at, openedAt: r.opened_at,
})

export class PageStore {
  #db: Db
  #onChange: (id: string) => void
  #now: () => number

  constructor(db: Db, onChange: (id: string) => void = () => {}, now: () => number = Date.now) {
    this.#db = db
    this.#onChange = onChange
    this.#now = now
  }

  /** `id` sert à l'import, où les pages se citent avant d'exister. */
  create(input: { id?: string; parentId?: string; title?: string; icon?: string; blocks?: Block[] }): Page {
    return this.#db.tx(() => {
      const parentId = input.parentId ?? null
      if (parentId) this.require(parentId)
      const id = input.id ?? randomUUID()
      const blocks = input.blocks ?? []
      this.#db.run(
        'INSERT INTO pages (id, parent_id, title, icon, position, blocks, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, parentId, input.title ?? '', input.icon ?? null, this.#nextPosition(parentId),
        JSON.stringify(blocks), this.#now(),
      )
      this.#saveLinks(id, blocks)
      this.#onChange(id)
      return this.require(id)
    })
  }

  get(id: string): Page | null {
    const row = this.#db.get<PageRow>(
      `SELECT ${META}, blocks, revision FROM pages WHERE id = ? AND trashed_at IS NULL`, id,
    )
    return row ? { ...toMeta(row), blocks: JSON.parse(row.blocks) as Block[], revision: row.revision } : null
  }

  tree(): PageMeta[] {
    return this.#list(`SELECT ${META} FROM pages WHERE trashed_at IS NULL ORDER BY position, rowid`)
  }

  recents(limit: number): PageMeta[] {
    return this.#list(
      `SELECT ${META} FROM pages WHERE trashed_at IS NULL AND opened_at IS NOT NULL ORDER BY opened_at DESC LIMIT ?`,
      limit,
    )
  }

  backlinks(id: string): PageMeta[] {
    return this.#list(
      `SELECT ${META} FROM pages WHERE trashed_at IS NULL
         AND id IN (SELECT source_id FROM links WHERE target_id = ?) ORDER BY title`,
      id,
    )
  }

  /** Pages parentes, de la racine au parent direct. */
  path(id: string): PageRef[] {
    return lineage(this.#db, id).slice(0, -1)
  }

  markOpened(id: string): void {
    this.#db.run('UPDATE pages SET opened_at = ? WHERE id = ?', this.#now(), id)
  }

  /** Réécrit la page hors de l'éditeur. Son document est refait : les éditeurs ouverts repartent de cette version. */
  update(id: string, patch: PagePatch): Page {
    return this.#db.tx(() => {
      this.#db.run('UPDATE pages SET doc = NULL, epoch = NULL WHERE id = ?', id)
      return this.derive(id, patch)
    })
  }

  /** Enregistre ce qui est déduit du document, qui lui ne change pas ici. */
  derive(id: string, patch: PagePatch): Page {
    return this.#db.tx(() => {
      const next = { ...this.require(id), ...patch }
      this.#db.run(
        'UPDATE pages SET title = ?, icon = ?, favorite = ?, blocks = ?, revision = revision + 1, updated_at = ? WHERE id = ?',
        next.title, next.icon, next.favorite ? 1 : 0, JSON.stringify(next.blocks), this.#now(), id,
      )
      if (patch.blocks) this.#saveLinks(id, patch.blocks)
      this.#onChange(id)
      return this.require(id)
    })
  }

  move(id: string, parentId: string | null, position: number): void {
    this.#db.tx(() => {
      this.require(id)
      if (parentId) {
        this.require(parentId)
        if (this.#branch(id).includes(parentId)) throw new CycleError('Une page ne peut pas être déplacée dans sa descendance')
      }
      const order = this.#siblings(parentId).filter((sibling) => sibling !== id)
      order.splice(Math.max(0, position), 0, id)
      this.#db.run('UPDATE pages SET parent_id = ? WHERE id = ?', parentId, id)
      order.forEach((sibling, i) => this.#db.run('UPDATE pages SET position = ? WHERE id = ?', i, sibling))
    })
  }

  /** Jette la page et ses sous-pages encore visibles. Renvoie les identifiants touchés. */
  trash(id: string): string[] {
    return this.#db.tx(() => {
      this.require(id)
      const branch = this.#branch(id)
      for (const page of branch) {
        this.#db.run('UPDATE pages SET trashed_at = ?, trash_root = ? WHERE id = ?', this.#now(), id, page)
        this.#onChange(page)
      }
      return branch
    })
  }

  restore(id: string): void {
    this.#db.tx(() => {
      const row = this.#db.get<{ parent_id: string | null }>(
        'SELECT parent_id FROM pages WHERE id = ? AND trash_root = id', id,
      )
      if (!row) throw new NotFoundError('Page absente de la corbeille')
      if (row.parent_id && !this.get(row.parent_id)) {
        this.#db.run('UPDATE pages SET parent_id = NULL WHERE id = ?', id)
      }
      const pages = this.#db.all<{ id: string }>('SELECT id FROM pages WHERE trash_root = ?', id)
      this.#db.run('UPDATE pages SET trashed_at = NULL, trash_root = NULL WHERE trash_root = ?', id)
      for (const page of pages) this.#onChange(page.id)
    })
  }

  trashed(): PageMeta[] {
    return this.#list(`SELECT ${META} FROM pages WHERE trash_root = id ORDER BY trashed_at DESC`)
  }

  purge(before: number): number {
    return this.#db.run('DELETE FROM pages WHERE trashed_at < ?', before)
  }

  require(id: string): Page {
    const page = this.get(id)
    if (!page) throw new NotFoundError('Page introuvable')
    return page
  }

  #list(sql: string, ...args: (string | number)[]): PageMeta[] {
    return this.#db.all<MetaRow>(sql, ...args).map(toMeta)
  }

  #nextPosition(parentId: string | null): number {
    return this.#db.get<{ next: number }>(
      'SELECT COALESCE(MAX(position) + 1, 0) AS next FROM pages WHERE parent_id IS ?', parentId,
    )!.next
  }

  #siblings(parentId: string | null): string[] {
    return this.#db.all<{ id: string }>(
      'SELECT id FROM pages WHERE parent_id IS ? AND trashed_at IS NULL ORDER BY position, rowid', parentId,
    ).map((row) => row.id)
  }

  #branch(id: string): string[] {
    return this.#db.all<{ id: string }>(
      `WITH RECURSIVE branch(id) AS (
         SELECT ? UNION SELECT p.id FROM pages p JOIN branch b ON p.parent_id = b.id WHERE p.trashed_at IS NULL
       ) SELECT id FROM branch`, id,
    ).map((row) => row.id)
  }

  #saveLinks(id: string, blocks: Block[]): void {
    this.#db.run('DELETE FROM links WHERE source_id = ?', id)
    for (const target of linkedPageIds(blocks)) {
      this.#db.run('INSERT INTO links (source_id, target_id) VALUES (?, ?)', id, target)
    }
  }
}
