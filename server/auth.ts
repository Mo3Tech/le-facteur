import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Db } from './db.ts'

export const MIN_PASSWORD_LENGTH = 12
export const SESSION_MS = 30 * 24 * 3600_000
const MAX_FAILURES = 5
const LOCK_MS = 15 * 60_000
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const KEY_BYTES = 32

export class AlreadyConfiguredError extends Error {}
export class WrongPasswordError extends Error {}
export class TooManyAttemptsError extends Error {}

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password.normalize('NFC'), salt, KEY_BYTES, SCRYPT, (error, key) => (error ? reject(error) : resolve(key)))
  })

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export class Auth {
  #db: Db
  #now: () => number
  /**
   * Essais ratés récents, toutes adresses confondues : derrière Tailscale Serve,
   * chaque requête semble venir du PC lui-même.
   */
  #failures: number[] = []

  constructor(db: Db, now: () => number) {
    this.#db = db
    this.#now = now
  }

  isConfigured(): boolean {
    return this.#stored() !== undefined
  }

  async setup(password: string): Promise<string> {
    if (this.isConfigured()) throw new AlreadyConfiguredError()
    const encoded = await this.#encode(password)
    // INSERT simple : si deux demandes arrivent ensemble, la seconde échoue sur la clé primaire.
    const inserted = this.#db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('password', ?)", encoded)
    if (!inserted) throw new AlreadyConfiguredError()
    return this.#openSession()
  }

  async login(password: string): Promise<string> {
    await this.#verify(password)
    return this.#openSession()
  }

  /** Change le mot de passe et ferme toutes les autres sessions. */
  async changePassword(current: string, next: string, token: string): Promise<void> {
    await this.#verify(current)
    const encoded = await this.#encode(next)
    this.#db.tx(() => {
      this.#db.run("UPDATE settings SET value = ? WHERE key = 'password'", encoded)
      this.#db.run('DELETE FROM sessions WHERE token_hash <> ?', hashToken(token))
    })
  }

  isOpen(token: string | undefined): token is string {
    if (!token) return false
    return this.#db.get('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?', hashToken(token), this.#now()) !== undefined
  }

  close(token: string): void {
    this.#db.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token))
  }

  #stored(): string | undefined {
    return this.#db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'password'")?.value
  }

  #openSession(): string {
    const token = randomBytes(32).toString('base64url')
    this.#db.run('DELETE FROM sessions WHERE expires_at <= ?', this.#now())
    this.#db.run('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)', hashToken(token), this.#now() + SESSION_MS)
    return token
  }

  async #encode(password: string): Promise<string> {
    const salt = randomBytes(16)
    return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`
  }

  async #verify(password: string): Promise<void> {
    this.#failures = this.#failures.filter((at) => at > this.#now() - LOCK_MS)
    if (this.#failures.length >= MAX_FAILURES) throw new TooManyAttemptsError()
    // L'essai est compté avant le calcul, sinon des essais simultanés passeraient tous.
    const attempt = this.#now()
    this.#failures.push(attempt)

    const [salt, key] = (this.#stored() ?? '').split(':').map((part) => Buffer.from(part, 'base64'))
    const valid = salt && key?.length === KEY_BYTES && timingSafeEqual(await derive(password, salt), key)
    if (!valid) throw new WrongPasswordError()
    this.#failures = []
  }
}
