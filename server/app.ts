import { createWriteStream, mkdirSync, mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import type { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import Fastify from 'fastify'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { HomeData, PageMeta, PageView, Session } from '../shared/types.ts'
import { AlreadyConfiguredError, Auth, MIN_PASSWORD_LENGTH, SESSION_MS, TooManyAttemptsError, WrongPasswordError } from './auth.ts'
import { Backups } from './backup.ts'
import { openDb } from './db.ts'
import type { Db } from './db.ts'
import { Documents, InvalidUpdateError, ReplacedError } from './documents.ts'
import { FileStore, MAX_FILE_BYTES, UnsupportedFileError } from './files.ts'
import { CycleError, NotFoundError, PageStore } from './pages.ts'
import { SearchIndex } from './search/index.ts'
import { exportAll } from './transfer/export.ts'
import { ImportError, importZip } from './transfer/import.ts'

export type AppOptions = {
  dataDir: string
  /** Par défaut, un dossier voisin des données. */
  backupDir?: string
  /** Interface compilée; sans elle, seule l'API répond. */
  webDir?: string
  /** Dans l'application Windows, rien n'écoute sur le réseau : la session Windows protège le wiki, sans mot de passe. */
  isDesktop?: boolean
  now?: () => number
  /** Destination des journaux; aucun journal si absente. */
  logStream?: Writable
}

export type Services = { db: Db; pages: PageStore; index: SearchIndex; files: FileStore; backups: Backups }

declare module 'fastify' {
  interface FastifyInstance { services: Services }
}

const COOKIE = 'facteur_session'
const OPEN_ROUTES = new Set(['/api/session', '/api/setup', '/api/login'])
const MAX_BODY = 10 * 1024 * 1024
const MAX_IMPORT = 2 * 1024 ** 3
const RECENT_PAGES = 12
const KEPT_BACKUPS = 14

const HEADERS = {
  // Les styles en ligne sont exigés par l'éditeur (positions de menus, largeurs de colonnes).
  'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

const isLoopback = (host: string): boolean => host === 'localhost' || host === '127.0.0.1'
// Tailscale gère la zone ts.net : un tiers ne peut pas y faire pointer un nom vers ce PC.
const isAllowedHost = (host: string): boolean => isLoopback(host) || host.endsWith('.ts.net')

function hostname(request: FastifyRequest): string {
  const url = URL.parse(`http://${request.headers.host ?? ''}`)
  return url?.hostname ?? ''
}

function isSameOrigin(request: FastifyRequest): boolean {
  const origin = URL.parse(request.headers.origin ?? '')
  return origin !== null && origin.host === request.headers.host
}

const password = { type: 'string', minLength: 1, maxLength: 1024 }
const newPassword = { ...password, minLength: MIN_PASSWORD_LENGTH }
const title = { type: 'string', maxLength: 2000 }
const base64 = { type: 'string', pattern: '^[A-Za-z0-9+/]*={0,2}$' }
const blocks = {
  type: 'array',
  items: { type: 'object', required: ['id', 'type'], properties: { id: { type: 'string' }, type: { type: 'string' } } },
}
/** Interrompt la réception dès que la limite est dépassée. */
function limitTo(maxBytes: number): Transform {
  let bytes = 0
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length
      if (bytes > maxBytes) done(Object.assign(new Error('Contenu trop volumineux'), { statusCode: 413 }))
      else done(null, chunk)
    },
  })
}

const body = (properties: Record<string, object>, required: string[] = []) => ({
  schema: { body: { type: 'object', properties, required, additionalProperties: false } },
})

function toResponse(error: unknown): { status: number; body: Record<string, unknown> } | null {
  if (error instanceof ReplacedError) return { status: 409, body: { error: error.message } }
  if (error instanceof InvalidUpdateError) return { status: 400, body: { error: error.message } }
  if (error instanceof NotFoundError) return { status: 404, body: { error: 'Page introuvable' } }
  if (error instanceof UnsupportedFileError) return { status: 415, body: { error: error.message } }
  if (error instanceof ImportError) return { status: 400, body: { error: error.message } }
  if (error instanceof CycleError) return { status: 400, body: { error: error.message } }
  if (error instanceof AlreadyConfiguredError) return { status: 409, body: { error: 'Le mot de passe existe déjà' } }
  if (error instanceof TooManyAttemptsError) return { status: 429, body: { error: 'Trop d’essais. Réessayez dans quinze minutes.' } }
  const status = (error as { statusCode?: number }).statusCode
  if (status === 413) return { status, body: { error: 'Contenu trop volumineux' } }
  if (status && status >= 400 && status < 500) return { status, body: { error: 'Demande invalide' } }
  return null
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const now = options.now ?? Date.now
  mkdirSync(options.dataDir, { recursive: true })
  const db = openDb(join(options.dataDir, 'facteur.db'))
  const index = new SearchIndex(db)
  const pages = new PageStore(db, (id) => index.put(id), now)
  const documents = new Documents(db, pages)
  const auth = new Auth(db, now)
  const files = new FileStore(options.dataDir)
  const target = options.backupDir ?? join(dirname(options.dataDir), 'sauvegardes')
  const backups = new Backups({ db, dataDir: options.dataDir, target, keep: KEPT_BACKUPS, now })

  const app = Fastify({
    bodyLimit: MAX_BODY,
    // Sans conversion de type : « un » ne doit pas devenir un nombre, ni un champ inconnu disparaître en silence.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
    logger: options.logStream ? {
      stream: options.logStream,
      // Le chemin seulement : la requête contient le texte cherché.
      serializers: { req: (request: { method: string; url: string }) => ({ method: request.method, path: request.url.split('?')[0] }) },
    } : false,
  })
  app.decorate('services', { db, pages, index, files, backups })
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, data, done) => done(null, data))
  // Un export peut peser plusieurs Go : il va sur le disque sans passer par la mémoire.
  app.addContentTypeParser('application/zip', { bodyLimit: MAX_IMPORT }, (_request, payload, done) => done(null, payload))
  app.addHook('onClose', async () => db.close())
  await app.register(cookie)

  app.addHook('onRequest', async (request, reply) => {
    reply.headers(HEADERS)
    if (options.isDesktop) return
    if (!isAllowedHost(hostname(request))) return reply.code(403).send({ error: 'Adresse non autorisée' })
    const path = request.url.split('?')[0]!
    if (!path.startsWith('/api/')) return
    reply.header('cache-control', 'no-store')
    if (request.method !== 'GET' && !isSameOrigin(request)) return reply.code(403).send({ error: 'Origine non autorisée' })
    if (!OPEN_ROUTES.has(path) && !auth.isOpen(request.cookies[COOKIE])) return reply.code(401).send({ error: 'Session fermée' })
  })

  app.setErrorHandler((error, request, reply) => {
    const known = toResponse(error)
    if (!known) request.log.error(error)
    return reply.code(known?.status ?? 500).send(known?.body ?? { error: 'Erreur interne' })
  })
  const { webDir } = options
  if (webDir) {
    await app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      setHeaders: (reply, path) => {
        // Les fichiers de assets/ portent une empreinte dans leur nom; les autres doivent être revérifiés.
        const hashed = path.startsWith(join(webDir, 'assets'))
        reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    })
  }
  app.setNotFoundHandler((request, reply) => {
    // /p/…, /search : ces adresses n'existent que dans l'interface.
    const isScreen = webDir && request.method === 'GET' && !request.url.startsWith('/api/') && !request.url.startsWith('/assets/')
    return isScreen ? reply.sendFile('index.html') : reply.code(404).send({ error: 'Introuvable' })
  })

  const cookieOptions = (request: FastifyRequest) => ({
    path: '/', httpOnly: true, sameSite: 'strict' as const, maxAge: SESSION_MS / 1000,
    // WebKit refuse un témoin Secure sur http://localhost, qui ne quitte jamais le PC.
    secure: !isLoopback(hostname(request)),
  })
  const openSession = (request: FastifyRequest, reply: FastifyReply, token: string) => {
    reply.setCookie(COOKIE, token, cookieOptions(request))
    return { ok: true }
  }

  app.get('/api/session', async (request): Promise<Session> => options.isDesktop ? { configured: true, authenticated: true, canSetup: false } : ({
    configured: auth.isConfigured(),
    authenticated: auth.isOpen(request.cookies[COOKIE]),
    canSetup: !auth.isConfigured() && isLoopback(hostname(request)),
  }))

  app.post<{ Body: { password: string } }>('/api/setup', body({ password: newPassword }, ['password']), async (request, reply) => {
    // Sinon, le premier appareil à trouver l'adresse pourrait s'approprier le wiki.
    if (!isLoopback(hostname(request))) return reply.code(403).send({ error: 'Le mot de passe se crée depuis le PC' })
    return openSession(request, reply, await auth.setup(request.body.password))
  })

  app.post<{ Body: { password: string } }>('/api/login', body({ password }, ['password']), async (request, reply) => {
    try {
      return openSession(request, reply, await auth.login(request.body.password))
    } catch (error) {
      if (error instanceof WrongPasswordError) return reply.code(401).send({ error: 'Mot de passe incorrect' })
      throw error
    }
  })

  app.post('/api/logout', async (request, reply) => {
    auth.close(request.cookies[COOKIE]!)
    reply.clearCookie(COOKIE, cookieOptions(request))
    return { ok: true }
  })

  app.post<{ Body: { current: string; next: string } }>('/api/password', body({ current: password, next: newPassword }, ['current', 'next']), async (request, reply) => {
    try {
      await auth.changePassword(request.body.current, request.body.next, request.cookies[COOKIE]!)
      return { ok: true }
    } catch (error) {
      if (error instanceof WrongPasswordError) return reply.code(403).send({ error: 'Mot de passe actuel incorrect' })
      throw error
    }
  })

  app.get('/api/home', async (): Promise<HomeData> => {
    const tree = pages.tree()
    return { recents: pages.recents(RECENT_PAGES), favorites: tree.filter((page) => page.favorite), tree }
  })

  app.post<{ Body: { parentId?: string; title?: string; icon?: string } }>('/api/pages', body({ parentId: { type: 'string' }, title, icon: { type: 'string', maxLength: 32 }, blocks }), async (request) => pages.create(request.body))

  app.get<{ Params: { id: string } }>('/api/pages/:id', async (request): Promise<PageView> => {
    const { state, epoch } = await documents.get(request.params.id)
    const page = pages.require(request.params.id)
    pages.markOpened(page.id)
    return { ...page, doc: Buffer.from(state).toString('base64'), epoch, path: pages.path(page.id), backlinks: pages.backlinks(page.id) }
  })

  app.post<{ Params: { id: string }; Body: { epoch: string; update: string; vector: string } }>('/api/pages/:id/sync', body({ epoch: { type: 'string' }, update: base64, vector: base64 }, ['epoch', 'update', 'vector']), async (request) => {
    const { epoch, update, vector } = request.body
    return documents.sync(request.params.id, epoch, Buffer.from(update, 'base64'), Buffer.from(vector, 'base64'))
  })

  app.delete<{ Params: { id: string } }>('/api/pages/:id', async (request) => ({ trashed: pages.trash(request.params.id) }))

  app.post<{ Params: { id: string }; Body: { parentId: string | null; position: number } }>('/api/pages/:id/move', body({ parentId: { type: ['string', 'null'] }, position: { type: 'integer', minimum: 0 } }, ['parentId', 'position']), async (request) => {
    pages.move(request.params.id, request.body.parentId, request.body.position)
    return { ok: true }
  })

  app.post<{ Params: { id: string } }>('/api/pages/:id/restore', async (request) => {
    pages.restore(request.params.id)
    return { ok: true }
  })

  app.delete('/api/trash', async () => ({ deleted: pages.purge(Infinity) }))

  app.get('/api/trash', async (): Promise<PageMeta[]> => pages.trashed())

  app.post<{ Body: Buffer | undefined }>('/api/files', { bodyLimit: MAX_FILE_BYTES }, async (request) =>
    files.save(request.body ?? Buffer.alloc(0)))

  app.get<{ Params: { id: string } }>('/api/files/:id', async (request, reply) => {
    const file = await files.read(request.params.id)
    if (!file) return reply.code(404).send({ error: 'Fichier introuvable' })
    return reply.type(file.mime).header('cache-control', 'private, max-age=31536000, immutable').send(file.data)
  })

  app.get('/api/backup', async () => backups.status())

  app.post('/api/backup', async () => {
    await backups.run()
    return backups.status()
  })

  app.get('/api/export', async (_request, reply) => {
    const day = new Date(now()).toISOString().slice(0, 10)
    return reply.type('application/zip').header('content-disposition', `attachment; filename="facteur-${day}.zip"`).send(exportAll({ pages, files }))
  })

  let importing = false
  app.post<{ Body: Readable | undefined }>('/api/import', { bodyLimit: MAX_IMPORT }, async (request, reply) => {
    if (!request.body) return reply.code(400).send({ error: 'Aucun fichier reçu' })
    if (importing) return reply.code(409).send({ error: 'Un import est déjà en cours' })
    importing = true
    const temp = mkdtempSync(join(tmpdir(), 'facteur-upload-'))
    try {
      const path = join(temp, 'import.zip')
      await pipeline(request.body, limitTo(MAX_IMPORT), createWriteStream(path))
      return await importZip({ db, pages, files }, path, {}, now())
    } finally {
      importing = false
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })

  app.get<{ Querystring: { q?: string; exact?: string } }>('/api/search', async (request) =>
    index.search(String(request.query.q ?? ''), { exact: request.query.exact === 'true' }))

  return app
}
