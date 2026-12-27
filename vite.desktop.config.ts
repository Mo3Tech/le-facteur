import { defineConfig } from 'vite'

/** Processus principal et pont de l'application Windows. */
export default defineConfig(({ mode }) => {
  const isPreload = mode === 'preload'
  return {
    publicDir: false,
    build: {
      ssr: isPreload ? 'desktop/preload.ts' : 'desktop/main.ts',
      outDir: 'dist-desktop',
      emptyOutDir: !isPreload,
      target: 'node24',
      // Le pont s'exécute dans un bac à sable, qui n'accepte que CommonJS.
      rollupOptions: { external: ['electron'], output: isPreload ? { format: 'cjs', entryFileNames: 'preload.cjs' } : { format: 'es', entryFileNames: 'main.js' } },
    },
  }
})
