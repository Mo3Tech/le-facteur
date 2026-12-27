const COMBINING = /\p{M}+/gu

/** Texte à la casse exacte, où les variantes typographiques d'un même caractère se valent. */
export function norm(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d\u00ab\u00bb]/g, '"')
    .replace(/[\s\p{Cc}]/gu, ' ')
}

// La casse change caractère par caractère pour que fold() et foldWithMap() restent identiques.
const foldChar = (c: string): string =>
  c < '\u0080' ? c.toLowerCase() : c.normalize('NFD').replace(COMBINING, '').toLowerCase()

/** Texte sans accents ni majuscules, base de la recherche normale. */
export function fold(s: string): string {
  let out = ''
  for (const c of norm(s)) out += foldChar(c)
  return out
}

/** Même résultat que fold(), avec la position d'origine de chaque caractère. Attend un texte passé par norm(). */
export function foldWithMap(text: string): { text: string; map: number[] } {
  let out = ''
  const map: number[] = []
  let at = 0
  for (const c of text) {
    const folded = foldChar(c)
    for (let i = 0; i < folded.length; i++) map.push(at)
    out += folded
    at += c.length
  }
  map.push(at)
  return { text: out, map }
}

export const charCount = (s: string): number => [...s].length

export const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}\p{M}]/u.test(c)
