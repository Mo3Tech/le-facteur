export type Stored<T> = { get: () => T; set: (value: T) => void }

/** Préférence gardée sur l'appareil. Un stockage plein ou bloqué ne doit jamais empêcher d'utiliser l'app. */
export function stored<T>(key: string, fallback: T): Stored<T> {
  const name = `facteur:${key}`
  return {
    get() {
      try {
        const raw = localStorage.getItem(name)
        return raw === null ? fallback : (JSON.parse(raw) as T)
      } catch {
        return fallback
      }
    },
    set(value) {
      try {
        if (value === null) localStorage.removeItem(name)
        else localStorage.setItem(name, JSON.stringify(value))
      } catch { /* préférence perdue au prochain chargement, sans conséquence */ }
    },
  }
}
