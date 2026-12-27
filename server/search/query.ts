import { norm } from '../../shared/normalize.ts'

export type Term = { text: string; phrase: boolean }

const MAX_LENGTH = 200
const MAX_TERMS = 10

/** Mots séparés par des espaces. Un guillemet non fermé vaut jusqu'à la fin : la personne tape encore. */
export function parseQuery(q: string): Term[] {
  const terms: Term[] = []
  for (const m of norm(q.slice(0, MAX_LENGTH)).matchAll(/(?<!\S)"([^"]*)"?|\S+/g)) {
    const phrase = m[1] !== undefined
    const text = (m[1] ?? m[0]).replace(/ +/g, ' ').trim()
    if (text) terms.push({ text, phrase })
  }
  return terms.slice(0, MAX_TERMS)
}
