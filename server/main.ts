import { resolve } from 'node:path'
import { buildApp } from './app.ts'
import { startMaintenance } from './maintenance.ts'

const HOST = '127.0.0.1'

const port = Number(process.env.FACTEUR_PORT ?? 4310)
const dataDir = resolve(process.env.FACTEUR_DATA ?? 'data')

const backupDir = process.env.FACTEUR_BACKUP ? resolve(process.env.FACTEUR_BACKUP) : undefined

const app = await buildApp({ dataDir, backupDir, webDir: resolve(import.meta.dirname, '../dist'), logStream: process.stdout })

startMaintenance(app)
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)))
}

await app.listen({ host: HOST, port })
app.services.index.vocabulary.load()
