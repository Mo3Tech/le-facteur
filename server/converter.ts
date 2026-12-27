async function create() {
  // Chargé au premier usage : le DOM simulé est lourd et inutile au démarrage.
  const [{ ServerBlockNoteEditor }, { getDocument }, { schema }] = await Promise.all([
    import('@blocknote/server-util'), import('@blocknote/server-util/dom'), import('../shared/schema.ts'),
  ])
  return ServerBlockNoteEditor.create({ schema }, getDocument())
}

export type Converter = Awaited<ReturnType<typeof create>>

let converter: Promise<Converter> | undefined

/** L'éditeur sans interface, pour convertir des pages côté serveur. */
export const loadConverter = (): Promise<Converter> => (converter ??= create())
