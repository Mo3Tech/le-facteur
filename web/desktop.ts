import type { DesktopBridge } from '../shared/types.ts'

declare global {
  interface Window { facteur?: DesktopBridge }
}

/** Présent seulement dans l'application Windows. */
export const desktop = window.facteur
