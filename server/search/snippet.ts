import type { SnippetPart } from '../../shared/types.ts'
import { foldWithMap, isWordChar, norm } from '../../shared/normalize.ts'

const WINDOW = 160
const LEAD = 50

/** Texte à repérer. wordStart : ne vaut qu'en début de mot, comme dans l'index des termes courts. */
export type Needle = { text: string; wordStart: boolean }

function* positions(haystack: string, needle: Needle): Generator<number> {
  for (let at = haystack.indexOf(needle.text); at !== -1; at = haystack.indexOf(needle.text, at + 1)) {
    if (!needle.wordStart || !isWordChar(haystack[at - 1])) yield at
  }
}

export function contains(haystack: string, needle: Needle): boolean {
  return !positions(haystack, needle).next().done
}

export function occurrences(haystack: string, needle: Needle): number {
  let count = 0
  for (const _ of positions(haystack, needle)) count++
  return count
}

function marksIn(line: string, needles: Needle[], exact: boolean): [number, number][] {
  const text = norm(line)
  const folded = exact ? null : foldWithMap(text)
  const found: [number, number][] = []
  for (const needle of needles) {
    for (const at of positions(folded?.text ?? text, needle)) {
      const end = at + needle.text.length
      found.push(folded ? [folded.map[at]!, folded.map[end]!] : [at, end])
    }
  }
  found.sort((a, b) => a[0] - b[0])

  const merged: [number, number][] = []
  for (const [start, end] of found) {
    const last = merged.at(-1)
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  return merged
}

/** Ligne qui contient le plus de termes, la première à égalité. -1 si aucune n'en contient. */
export function bestLine(lines: string[], needles: Needle[], normalize: (s: string) => string): number {
  let best = -1
  let bestCount = 0
  for (const [i, line] of lines.entries()) {
    const text = normalize(line)
    const count = needles.filter((needle) => contains(text, needle)).length
    if (count > bestCount) {
      best = i
      bestCount = count
    }
    if (bestCount === needles.length) break
  }
  return best
}

export function buildSnippet(original: string, needles: Needle[], exact: boolean): SnippetPart[] {
  const line = original.normalize('NFC')
  const marks = marksIn(line, needles, exact)
  const first = marks[0] ?? [0, 0]

  // Couper sur une espace évite aussi de séparer les deux moitiés d'un émoji.
  let from = Math.max(0, first[0] - LEAD)
  if (from > 0) {
    const space = line.indexOf(' ', from)
    from = space === -1 || space >= first[0] ? first[0] : space + 1
  }
  let to = Math.min(line.length, from + WINDOW)
  if (to < line.length) {
    const space = line.lastIndexOf(' ', to)
    if (space > first[1]) to = space
  }

  const parts: SnippetPart[] = []
  const push = (text: string, match: boolean): void => {
    if (text) parts.push({ text, match })
  }
  if (from > 0) push('…', false)
  let at = from
  for (const [start, end] of marks) {
    if (start >= to) break
    push(line.slice(at, start), false)
    at = Math.min(end, to)
    push(line.slice(start, at), true)
  }
  push(line.slice(at, to), false)
  if (to < line.length) push('…', false)
  return parts
}
