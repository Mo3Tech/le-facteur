import type { DesktopBridge } from '../shared/types.ts'

declare global {
  interface Window { alinea?: DesktopBridge }
}

/** Présent seulement dans l'application Windows. */
export const desktop = window.alinea
