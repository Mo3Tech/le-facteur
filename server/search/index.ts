import type { Block, Hit, SearchResult } from '../../shared/types.ts'
import { blockLines } from '../blocks.ts'
import type { Db } from '../db.ts'
import { charCount, fold, norm } from './normalize.ts'
import { parseQuery } from './query.ts'
import type { Term } from './query.ts'
import { bestLine, buildSnippet, contains, occurrences } from './snippet.ts'
import type { Needle } from './snippet.ts'
import { Vocabulary } from './typo.ts'

const TRIGRAM = 3
const DEFAULT_LIMIT = 30
/** Avec moins de résultats, on cherche aussi une faute de frappe. */
const FEW_HITS = 3
/**
 * Jusqu'à ce nombre, toutes les pages trouvées sont lues et classées par pertinence.
 * Au-delà, les termes sont trop répandus pour départager les pages : la date suffit.
 */
const RANKED_MAX = 300
const TYPICAL_LENGTH = 2000

type EntryRow = { id: number; page_id: string; title: string; folded_title: string; body: string; block_ids: string }

type Candidate = { id: number }

type Match = { table: 'fts_folded' | 'fts_exact' | 'fts_words'; expression: string }

type Plan = {
  needles: Needle[]
  /** Une page doit satisfaire toutes ces expressions FTS5. */
  matches: Match[]
  /** L'index ne suffit pas à trancher : le texte de chaque candidat est relu. */
  verify: Needle[]
}

type Query = Plan & { exact: boolean; whole: string }

/** Fréquence des termes, amortie, et ramenée à la longueur du texte (BM25 sans le poids par rareté). */
function relevance(body: string, needles: Needle[]): number {
  const length = 0.25 + 0.75 * (body.length / TYPICAL_LENGTH)
  return needles.reduce((sum, needle) => {
    const count = occurrences(body, needle)
    return sum + count / (count + 1.2 * length)
  }, 0)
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
  readonly vocabulary: Vocabulary
  #db: Db

  constructor(db: Db) {
    this.#db = db
    this.vocabulary = new Vocabulary(db)
  }

  /** Aligne l'index sur l'état actuel de la page, y compris si elle est à la corbeille. */
  put(pageId: string): void {
    this.#db.tx(() => {
      this.remove(pageId)
      const page = this.#db.get<{ title: string; blocks: string }>(
        'SELECT title, blocks FROM pages WHERE id = ? AND trashed_at IS NULL', pageId,
      )
      if (!page) return
      const title = page.title.normalize('NFC').trim()
      const lines = blockLines(JSON.parse(page.blocks) as Block[])
      const body = lines.map((line) => line.text).join('\n').normalize('NFC')
      const { id } = this.#db.get<{ id: number }>(
        `INSERT INTO entries (page_id, title, folded_title, body, block_ids)
         VALUES (?, ?, ?, ?, ?) RETURNING id`,
        pageId, title, fold(title), body, JSON.stringify(lines.map((line) => line.blockId)),
      )!
      const insert = (table: string, normalize: (s: string) => string): void => {
        this.#db.run(`INSERT INTO ${table} (rowid, title, body) VALUES (?, ?, ?)`, id, normalize(title), normalize(body))
      }
      insert('fts_folded', fold)
      insert('fts_exact', norm)
      insert('fts_words', fold)
      this.vocabulary.add(`${title}\n${body}`)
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
      for (const { id } of this.#db.all<{ id: string }>('SELECT id FROM pages WHERE trashed_at IS NULL ORDER BY updated_at')) this.put(id)
    })
  }

  search(q: string, options: { exact: boolean; limit?: number }): SearchResult {
    const start = performance.now()
    const limit = options.limit ?? DEFAULT_LIMIT
    const terms = parseQuery(q)
    const hits = this.#find(terms, options.exact, limit)
    const near = options.exact || hits.length >= FEW_HITS ? null : this.#findNear(terms, hits, limit)
    return { hits, near, tookMs: performance.now() - start }
  }

  #findNear(terms: Term[], known: Hit[], limit: number): SearchResult['near'] {
    const choices = terms.map(({ text, phrase }) => {
      const word = fold(text)
      return phrase || this.vocabulary.has(word) ? [] : this.vocabulary.nearest(word)
    })
    const attempts = Math.max(0, ...choices.map((words) => words.length))
    const knownIds = new Set(known.map((hit) => hit.pageId))
    for (let i = 0; i < attempts; i++) {
      const corrected = terms.map((term, t) => {
        const words = choices[t]!
        return words.length ? { ...term, text: words[Math.min(i, words.length - 1)]! } : term
      })
      const hits = this.#find(corrected, false, limit).filter((hit) => !knownIds.has(hit.pageId))
      if (hits.length) return { term: corrected.map((term) => term.text).join(' '), hits }
    }
    return null
  }

  #find(terms: Term[], exact: boolean, limit: number): Hit[] {
    const plan = planQuery(terms, exact)
    if (!plan.matches.length) return []
    const query: Query = { ...plan, exact, whole: fold(terms.map((term) => term.text).join(' ')) }
    const ids = this.#match(query, `LIMIT ${RANKED_MAX + 1}`)
    const rows = ids.length <= RANKED_MAX ? this.#ranked(query, ids) : this.#byDate(query)

    const hits: Hit[] = []
    for (const row of rows) {
      hits.push(this.#toHit(row, plan.needles, exact))
      if (hits.length === limit) break
    }
    return hits
  }

  /** Pages qui satisfont la requête, de la plus récente à la plus ancienne. */
  #match(query: Query, tail: string, column?: 'title'): Candidate[] {
    return [...this.#stream(query, tail, column)]
  }

  #stream({ matches }: Query, tail = '', column?: 'title'): Iterable<Candidate> {
    const [main, ...others] = matches as [Match, ...Match[]]
    // Le « + » empêche SQLite de relancer MATCH pour chaque rowid de la liste.
    const rest = others.map((m) => `AND +rowid IN (SELECT rowid FROM ${m.table} WHERE ${m.table} MATCH ?)`).join(' ')
    return this.#db.iterate<Candidate>(
      `SELECT rowid AS id FROM ${main.table} WHERE ${main.table} MATCH ? ${rest} ORDER BY rowid DESC ${tail}`,
      ...matches.map((m) => (column ? `${column} : (${m.expression})` : m.expression)),
    )
  }

  #read(id: number, verify: Needle[], normalize: (s: string) => string): EntryRow | null {
    const row = this.#db.get<EntryRow>(
      'SELECT id, page_id, title, folded_title, body, block_ids FROM entries WHERE id = ?', id,
    )!
    if (!verify.length) return row
    const text = normalize(`${row.title}\n${row.body}`)
    return verify.every((needle) => contains(text, needle)) ? row : null
  }

  /** Titre exact, début du titre, ailleurs dans le titre, puis contenu. À égalité : pertinence, puis date. */
  #ranked({ needles, verify, exact, whole }: Query, ids: Candidate[]): EntryRow[] {
    const normalize = exact ? norm : fold
    return ids
      .map(({ id }) => this.#read(id, verify, normalize))
      .filter((row) => row !== null)
      .map((row) => {
        const title = exact ? norm(row.title) : row.folded_title
        const tier = row.folded_title === whole ? 0
          : row.folded_title.startsWith(whole) ? 1
          : needles.every((needle) => contains(title, needle)) ? 2 : 3
        return { row, tier, score: relevance(normalize(row.body), needles) }
      })
      .sort((a, b) => a.tier - b.tier || b.score - a.score || b.row.id - a.row.id)
      .map(({ row }) => row)
  }

  /** Mêmes paliers, lus à la demande : la lecture s'arrête dès que l'écran est rempli. */
  *#byDate(query: Query): Generator<EntryRow> {
    const { needles, verify, exact, whole } = query
    const normalize = exact ? norm : fold
    const seen = new Set<number>()
    // Un titre qui commence par la requête la satisfait déjà; seule la casse exacte reste à relire.
    const byTitle = this.#db.iterate<Candidate>(
      `SELECT id FROM entries WHERE folded_title >= ? AND folded_title < ?
        ORDER BY folded_title = ? DESC, id DESC`,
      whole, `${whole}\u{10ffff}`, whole,
    )
    const tiers: [Iterable<Candidate>, Needle[]][] = [
      [byTitle, exact ? needles : []],
      [this.#stream(query, '', 'title'), verify],
      [this.#stream(query), verify],
    ]
    for (const [ids, toVerify] of tiers) {
      for (const { id } of ids) {
        const row = seen.has(id) ? null : this.#read(id, toVerify, normalize)
        if (!row) continue
        seen.add(id)
        yield row
      }
    }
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
