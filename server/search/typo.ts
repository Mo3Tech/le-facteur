import type { Db } from '../db.ts'
import { fold } from '../../shared/normalize.ts'

const MIN_LENGTH = 4
const TWO_ERRORS_FROM = 8
const CANDIDATES = 3

/** Distance d'édition où une inversion de deux lettres voisines compte pour 1. Renvoie max + 1 au-delà de max. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let beforeLast: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let lowest = i
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      let cost = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, beforeLast[j - 2]! + 1)
      row.push(cost)
      if (cost < lowest) lowest = cost
    }
    if (lowest > max) return max + 1
    beforeLast = last
    last = row
  }
  return Math.min(last[b.length]!, max + 1)
}

/** Un bit par lettre présente : écarte la plupart des mots sans calculer leur distance. */
function letters(word: string): number {
  let mask = 0
  for (let i = 0; i < word.length; i++) mask |= 1 << (word.charCodeAt(i) & 31)
  return mask
}

function bitCount(n: number): number {
  let count = 0
  for (let rest = n; rest !== 0; rest &= rest - 1) count++
  return count
}

type Word = { text: string; mask: number; pages: number }

export class Vocabulary {
  #db: Db
  #words: Map<string, Word> | null = null
  #byLength: Word[][] = []

  constructor(db: Db) {
    this.#db = db
  }

  /** Lit le vocabulaire de l'index. Fait d'avance, évite d'attendre à la première faute. */
  load(): void {
    this.#words = new Map()
    this.#byLength = []
    for (const row of this.#db.iterate<{ term: string; doc: number }>('SELECT term, doc FROM vocabulary')) {
      this.#insert(row.term, row.doc)
    }
  }

  /**
   * Ajoute les mots d'une page sans relire tout le vocabulaire. Les mots disparus restent
   * jusqu'au prochain démarrage : c'est pourquoi nearest() propose plusieurs candidats.
   */
  add(text: string): void {
    if (!this.#words) return
    for (const [word] of fold(text).matchAll(/[\p{L}\p{N}]+/gu)) this.#insert(word, 1)
  }

  has(word: string): boolean {
    if (!this.#words) this.load()
    return this.#words!.has(word)
  }

  /** Mots proches, du plus au moins probable. */
  nearest(term: string): string[] {
    if (!this.#words) this.load()
    if (term.length < MIN_LENGTH) return []
    const max = term.length >= TWO_ERRORS_FROM ? 2 : 1
    const mask = letters(term)
    const found: { word: Word; errors: number }[] = []
    for (let length = term.length - max; length <= term.length + max; length++) {
      for (const word of this.#byLength[length] ?? []) {
        // Une erreur change au plus deux lettres de l'ensemble : une retirée, une ajoutée.
        if (bitCount(word.mask ^ mask) > 2 * max) continue
        const errors = distance(term, word.text, max)
        if (errors > 0 && errors <= max) found.push({ word, errors })
      }
    }
    found.sort((a, b) => a.errors - b.errors || b.word.pages - a.word.pages || (a.word.text < b.word.text ? -1 : 1))
    return found.slice(0, CANDIDATES).map(({ word }) => word.text)
  }

  #insert(text: string, pages: number): void {
    if (text.length < MIN_LENGTH - 1 || this.#words!.has(text)) return
    const word = { text, mask: letters(text), pages }
    this.#words!.set(text, word)
    ;(this.#byLength[text.length] ??= []).push(word)
  }
}
