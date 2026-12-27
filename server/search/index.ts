import type { Block, Hit, SearchResult } from '../../shared/types.ts'
import { blockLines } from '../blocks.ts'
import type { Db } from '../db.ts'
import { charCount, fold, norm } from './normalize.ts'
import { parseQuery } from './query.ts'
import type { Term } from './query.ts'
import { bestLine, buildSnippet, contains } from './snippet.ts'
import type { Needle } from './snippet.ts'

const TRIGRAM = 3
const DEFAULT_LIMIT = 30

type EntryRow = { page_id: string; title: string; body: string; block_ids: string }

type Plan = {
  needles: Needle[]
  /** Expression FTS5 par table; une ligne doit satisfaire toutes les tables présentes. */
  matches: { table: 'fts_folded' | 'fts_exact' | 'fts_words'; expression: string }[]
  /** L'index ne suffit pas à trancher : le texte de chaque candidat est relu. */
  verify: Needle[]
}

const quote = (s: string): string => `"${s.replaceAll('"', '""')}"`

/**
 * Trois caractères ou plus : index trigramme, donc n'importe où dans un mot.
 * Moins : index des débuts de mots, relu si la casse ou un symbole compte.
 */
function planQuery(terms: Term[], exact: boolean): Plan {
  const long: string[] = []
  const short: string[] = []
  const plan: Plan = { needles: [], matches: [], verify: [] }

  for (const term of terms) {
    const text = exact ? term.text : fold(term.text)
    if (!text) continue
    if (charCount(text) >= TRIGRAM) {
      long.push(quote(text))
      plan.needles.push({ text, wordStart: false })
      continue
    }
    const word = fold(text).match(/[\p{L}\p{N}]+/u)?.[0]
    const isPlainWord = word !== undefined && word === fold(text)
    const needle = { text, wordStart: isPlainWord }
    if (word) short.push(`${quote(word)} *`)
    if (exact || !isPlainWord) plan.verify.push(needle)
    plan.needles.push(needle)
  }

  if (long.length) plan.matches.push({ table: exact ? 'fts_exact' : 'fts_folded', expression: long.join(' AND ') })
  if (short.length) plan.matches.push({ table: 'fts_words', expression: short.join(' AND ') })
  return plan
}

export class SearchIndex {
  #db: Db

  constructor(db: Db) {
    this.#db = db
  }

  /** Aligne l'index sur l'état actuel de la page, y compris si elle est à la corbeille. */
  put(pageId: string): void {
    this.#db.tx(() => {
      this.remove(pageId)
      const page = this.#db.get<{ title: string; blocks: string; updated_at: number }>(
        'SELECT title, blocks, updated_at FROM pages WHERE id = ? AND trashed_at IS NULL', pageId,
      )
      if (!page) return
      const title = page.title.normalize('NFC').trim()
      const lines = blockLines(JSON.parse(page.blocks) as Block[])
      const body = lines.map((line) => line.text).join('\n').normalize('NFC')
      const { id } = this.#db.get<{ id: number }>(
        `INSERT INTO entries (page_id, title, folded_title, body, block_ids, updated_at)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
        pageId, title, fold(title), body, JSON.stringify(lines.map((line) => line.blockId)), page.updated_at,
      )!
      const insert = (table: string, normalize: (s: string) => string): void => {
        this.#db.run(`INSERT INTO ${table} (rowid, title, body) VALUES (?, ?, ?)`, id, normalize(title), normalize(body))
      }
      insert('fts_folded', fold)
      insert('fts_exact', norm)
      insert('fts_words', fold)
    })
  }

  remove(pageId: string): void {
    this.#db.tx(() => {
      const entry = this.#db.get<{ id: number }>('SELECT id FROM entries WHERE page_id = ?', pageId)
      if (!entry) return
      for (const table of ['fts_folded', 'fts_exact', 'fts_words']) {
        this.#db.run(`DELETE FROM ${table} WHERE rowid = ?`, entry.id)
      }
      this.#db.run('DELETE FROM entries WHERE id = ?', entry.id)
    })
  }

  rebuild(): void {
    this.#db.tx(() => {
      for (const table of ['fts_folded', 'fts_exact', 'fts_words']) {
        this.#db.run(`INSERT INTO ${table} (${table}) VALUES ('delete-all')`)
      }
      this.#db.run('DELETE FROM entries')
      for (const { id } of this.#db.all<{ id: string }>('SELECT id FROM pages WHERE trashed_at IS NULL')) this.put(id)
    })
  }

  search(q: string, options: { exact: boolean; limit?: number }): SearchResult {
    const start = performance.now()
    const hits = this.#find(parseQuery(q), options.exact, options.limit ?? DEFAULT_LIMIT)
    return { hits, near: null, tookMs: performance.now() - start }
  }

  #find(terms: Term[], exact: boolean, limit: number): Hit[] {
    const plan = planQuery(terms, exact)
    if (!plan.matches.length) return []

    const hits: Hit[] = []
    const normalize = exact ? norm : fold
    for (const row of this.#candidates(plan, fold(terms.map((term) => term.text).join(' ')))) {
      if (plan.verify.length) {
        const text = normalize(`${row.title}\n${row.body}`)
        if (!plan.verify.every((needle) => contains(text, needle))) continue
      }
      hits.push(this.#toHit(row, plan.needles, exact))
      if (hits.length === limit) break
    }
    return hits
  }

  /** Titre exact, début du titre, ailleurs dans le titre, puis contenu. À égalité : pertinence, puis date. */
  #candidates({ matches }: Plan, whole: string): Iterable<EntryRow> {
    const [main, ...others] = matches
    const inTitle = matches.map((m) => `e.id IN (SELECT rowid FROM ${m.table} WHERE ${m.table} MATCH ?)`).join(' AND ')
    // La pertinence d'une ou deux lettres n'a pas de sens et coûterait cher : la date suffit.
    const relevance = main!.table === 'fts_words' ? '' : `${main!.table}.rank,`
    return this.#db.iterate<EntryRow>(
      `SELECT e.page_id, e.title, e.body, e.block_ids
         FROM ${main!.table} JOIN entries e ON e.id = ${main!.table}.rowid
        WHERE ${main!.table} MATCH ?
          ${others.map((m) => `AND e.id IN (SELECT rowid FROM ${m.table} WHERE ${m.table} MATCH ?)`).join(' ')}
        ORDER BY CASE
            WHEN e.folded_title = ? THEN 0
            WHEN substr(e.folded_title, 1, ?) = ? THEN 1
            WHEN ${inTitle} THEN 2
            ELSE 3 END,
          ${relevance} e.updated_at DESC`,
      main!.expression, ...others.map((m) => m.expression),
      whole, charCount(whole), whole, ...matches.map((m) => `title : (${m.expression})`),
    )
  }

  #toHit(row: EntryRow, needles: Needle[], exact: boolean): Hit {
    const lines = row.body.split('\n')
    const at = bestLine(lines, needles, exact ? norm : fold)
    return {
      kind: 'page',
      pageId: row.page_id,
      ...this.#location(row.page_id),
      title: row.title,
      blockId: at === -1 ? null : (JSON.parse(row.block_ids) as string[])[at] ?? null,
      snippet: buildSnippet(lines[Math.max(at, 0)] ?? '', at === -1 ? [] : needles, exact),
    }
  }

  #location(pageId: string): { icon: string | null; path: string[] } {
    const chain = this.#db.all<{ title: string; icon: string | null }>(
      `WITH RECURSIVE up(id, parent_id, title, icon, depth) AS (
         SELECT id, parent_id, title, icon, 0 FROM pages WHERE id = ?
         UNION ALL SELECT p.id, p.parent_id, p.title, p.icon, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id
       ) SELECT title, icon FROM up ORDER BY depth`, pageId,
    )
    return { icon: chain[0]?.icon ?? null, path: chain.slice(1).reverse().map((page) => page.title) }
  }
}
