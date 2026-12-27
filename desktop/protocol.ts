import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import type { FastifyInstance, InjectOptions } from 'fastify'

export const ORIGIN = 'app://facteur'

/** Fait répondre le serveur directement, sans ouvrir de port sur le PC. */
export async function respond(app: FastifyInstance, request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (url.host !== 'facteur') return new Response(null, { status: 404 })
  const answer = await app.inject({
    method: request.method as InjectOptions['method'],
    url: url.pathname + url.search,
    headers: { ...Object.fromEntries(request.headers), host: url.host },
    payload: request.body ? Readable.fromWeb(request.body as ReadableStream) : undefined,
    // Un export ou une image ne doit pas tenir entièrement en mémoire.
    payloadAsStream: true,
  })
  const headers = Object.entries(answer.headers).flatMap(([name, value]) =>
    value === undefined ? [] : [[name, String(value)] as [string, string]])
  const isEmpty = answer.statusCode === 204 || answer.statusCode === 304
  return new Response(isEmpty ? null : Readable.toWeb(answer.stream()) as unknown as BodyInit, { status: answer.statusCode, headers })
}
