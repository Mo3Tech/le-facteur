/**
 * Mesure la recherche sur le volume cible de la conception.
 * Utilisation : node scripts/bench-search.ts
 * Code de sortie 1 si le 95e centile atteint 50 ms, tous types confondus ou pour un type donné.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../server/db.ts'
import { PageStore } from '../server/pages.ts'
import { SearchIndex } from '../server/search/index.ts'

const PAGES = Number(process.env.BENCH_PAGES ?? 20_000)
const WORDS_PER_PAGE = 80
const VOCABULARY = 120_000
const MIN_DISTINCT = PAGES >= 20_000 ? 100_000 : 0
const TARGET_MS = 50
const PER_KIND = 60

let seed = 20261226
/** Suite pseudo-aléatoire fixe (mulberry32), pour comparer deux exécutions. */
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!

const ONSETS = ['b', 'c', 'd', 'f', 'g', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'ch', 'pr', 'tr', 'gr', 'cl', 'st', '']
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'é', 'è', 'ou', 'an', 'on', 'in', 'eau']
const ENDS = ['', '', '', 'r', 's', 't', 'l', 'x', 'c']
const makeWord = (): string => Array.from({ length: 2 + Math.floor(random() * 3) }, () => pick(ONSETS) + pick(VOWELS) + pick(ENDS)).join('')

const dir = mkdtempSync(join(tmpdir(), 'facteur-bench-'))
const db = openDb(join(dir, 'bench.db'))
try {
  const started = performance.now()
  const set = new Set<string>()
  while (set.size < VOCABULARY) set.add(makeWord())
  const words = [...set]
  // Loi de Zipf approchée : quelques mots sont partout, la plupart sont rares, comme dans un vrai texte.
  const common = (): string => words[Math.floor(words.length ** random()) - 1] ?? words[0]!

  const index = new SearchIndex(db)
  const pages = new PageStore(db, (id) => index.put(id))
  let next = 0
  const sentence = (length: number): string => Array.from({ length }, (_, i) => {
    const word = i % 10 === 0 ? words[next++ % words.length]! : common()
    return random() < 0.1 ? word[0]!.toUpperCase() + word.slice(1) : word
  }).join(' ')
  db.tx(() => {
    for (let i = 0; i < PAGES; i++) {
      pages.create({
        title: sentence(3),
        blocks: Array.from({ length: 4 }, (_, b) => ({
          id: `b${b}`, type: 'paragraph', content: [{ type: 'text', text: sentence(WORDS_PER_PAGE / 4), styles: {} }],
        })),
      })
    }
  })
  const distinct = db.get<{ n: number }>('SELECT count(*) n FROM vocabulary')!.n
  console.log(`${PAGES} pages, ${distinct} mots distincts, préparés en ${((performance.now() - started) / 1000).toFixed(1)} s`)
  if (distinct < MIN_DISTINCT) throw new Error(`Seulement ${distinct} mots distincts : la mesure ne vaudrait rien`)

  const loadStart = performance.now()
  index.vocabulary.load()
  console.log(`vocabulaire lu en ${(performance.now() - loadStart).toFixed(0)} ms (au démarrage)`)

  const middle = (word: string): string => word.slice(1, Math.max(4, word.length - 1))
  const swap = (word: string): string => {
    const at = 1 + Math.floor(random() * (word.length - 2))
    return word.slice(0, at) + word[at + 1]! + word[at]! + word.slice(at + 2)
  }
  const long = (): string => { for (;;) { const word = pick(words); if (word.length >= 7) return word } }
  const queries: Record<string, () => [string, boolean]> = {
    '1 lettre': () => [pick([...'abcdefglmnoprstv']), false],
    '2 lettres': () => [common().slice(0, 2), false],
    '2 lettres, Aa': () => [common().slice(0, 2), true],
    '2 lettres rares, Aa': () => [pick(['Zz', 'Qx', 'Wk', 'BR']), true],
    '3 lettres': () => [common().slice(0, 3), false],
    'mot courant': () => [words[Math.floor(random() * 20)]!, false],
    'mot rare': () => [pick(words), false],
    'milieu de mot': () => [middle(long()), false],
    'mot, Aa': () => [common(), true],
    'deux mots': () => [`${common()} ${common()}`, false],
    'mot et lettre': () => [`${common()} ${pick([...'abcdep'])}`, false],
    'faute de frappe': () => [swap(long()), false],
  }

  const percentile = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!
  const all: number[] = []
  const slow: string[] = []
  const report = (kind: string, times: number[]): void => {
    times.sort((a, b) => a - b)
    const p95 = percentile(times, 0.95)
    if (p95 >= TARGET_MS) slow.push(kind)
    console.log(`${kind.padEnd(22)} p50 ${percentile(times, 0.5).toFixed(1).padStart(6)}   p95 ${p95.toFixed(1).padStart(6)}   max ${times.at(-1)!.toFixed(1).padStart(6)} ms`)
  }
  for (const [kind, make] of Object.entries(queries)) {
    const times: number[] = []
    for (let i = 0; i < PER_KIND; i++) {
      const [q, exact] = make()
      const start = performance.now()
      index.search(q, { exact })
      times.push(performance.now() - start)
    }
    all.push(...times)
    report(kind, times)
  }
  report('TOTAL', all)
  console.log(slow.length ? `Cible de ${TARGET_MS} ms dépassée : ${slow.join(', ')}` : `Cible de ${TARGET_MS} ms tenue pour chaque type`)
  process.exitCode = slow.length ? 1 : 0
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
