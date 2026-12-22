import { readFileSync } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'

export class Failure extends Error {
  status: number
  constructor(status = 502) {
    super('Request failed')
    this.status = status
  }
}

export function valid(condition: unknown): asserts condition {
  if (!condition) throw new Failure()
}

export function integer(value: unknown, min = 0): number {
  valid(typeof value === 'number' && Number.isSafeInteger(value) && value >= min)
  return value
}

export function text(value: unknown): string {
  valid(typeof value === 'string' && value.trim() && value.length <= 512)
  return value
}

export function record(value: unknown): Record<string, unknown> {
  valid(value && typeof value === 'object' && !Array.isArray(value))
  return value as Record<string, unknown>
}

export function list(value: unknown): unknown[] {
  valid(Array.isArray(value))
  return value
}

function parseId(input: string): number {
  valid(/^[1-9]\d*$/.test(input))
  return integer(Number(input), 1)
}

type Credentials = { authorization: string; 'new-api-user'?: string }
export type Config = { url: string; admin: Credentials; excluded: Set<number> }

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const url = new URL(env.NEW_API_URL ?? '')
  valid(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash)
  const file = env.NEW_API_ADMIN_TOKEN_FILE?.trim()
  const direct = env.NEW_API_ADMIN_TOKEN?.trim()
  valid(!!direct !== !!file)
  const token = file ? readFileSync(file, 'utf8').trim() : direct
  valid(token && /^[\x21-\x7e]+$/.test(token))
  const id = parseId(env.NEW_API_ADMIN_USER_ID?.trim() ?? '')
  const excluded = env.EXCLUDE_USER_IDS?.trim()
  return {
    url: url.href.replace(/\/+$/, ''),
    admin: { authorization: `Bearer ${token}`, 'new-api-user': String(id) },
    excluded: new Set(excluded ? excluded.split(',').map(v => parseId(v.trim())) : []),
  }
}

// These are the only routes on which the service itself supplies credentials.
type AdminRoute = '/api/user/' | '/api/data/flow' | '/api/data/' | '/api/log/'
type UserRoute = '/api/user/self' | '/api/user/models' | '/api/pricing'
type Params = Record<string, string | number>

// Bound decompressed bytes as well as time. Never include upstream errors, redirects,
// credentials or response bodies in service logs or client error messages.
async function readJson(response: Response): Promise<unknown> {
  const max = 8 * 1024 * 1024
  valid(response.body)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body) {
    size += part.byteLength
    valid(size <= max)
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

export function newApi(config: Config) {
  let running = 0
  async function get(route: AdminRoute | UserRoute, params: Params, headers: Credentials, signal: AbortSignal) {
    if (running >= 16) throw new Failure(503)
    running++
    try {
      const url = new URL(config.url + route)
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
      const response = await fetch(url, {
        headers, redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
      })
      const self = route === '/api/user/self'
      if (!response.ok) {
        await response.body?.cancel()
        if (self && [401, 403].includes(response.status)) throw new Failure(response.status)
        throw new Failure(response.status === 429 ? 503 : 502)
      }
      const body = record(await readJson(response))
      if (body.success !== true) throw new Failure(self ? 401 : 502)
      return body.data
    } catch (error) {
      if (error instanceof Failure) throw error
      if (error instanceof Error && error.name === 'TimeoutError') throw new Failure(504)
      throw new Failure()
    } finally {
      running--
    }
  }

  async function visibleModels(input: IncomingHttpHeaders): Promise<Set<string>> {
    const authorization = input.authorization
    const claimed = input['new-api-user']
    if (!authorization || !/^Bearer [\x21-\x7e]+$/i.test(authorization)) throw new Failure(401)
    const headers: Credentials = { authorization }
    if (claimed !== undefined) {
      if (typeof claimed !== 'string' || !/^[1-9]\d*$/.test(claimed)) throw new Failure(401)
      headers['new-api-user'] = claimed
    }
    // Recheck identity and permissions before every cache lookup. Do not use cookies,
    // a browser-provided role or a previously cached session for this decision.
    const signal = AbortSignal.timeout(10000)
    const user = record(await get('/api/user/self', {}, headers, signal))
    const id = String(integer(user.id, 1))
    if (user.status !== 1 || (claimed && id !== claimed)) throw new Failure(403)
    headers['new-api-user'] = id
    const [models, pricing] = await Promise.all([
      get('/api/user/models', {}, headers, signal), get('/api/pricing', {}, headers, signal),
    ])
    const allowed = new Set(list(models).map(text))
    const published = list(pricing).map(item => text(record(item).model_name))
    return new Set(published.filter(model => allowed.has(model)))
  }

  return {
    visibleModels,
    admin: (route: AdminRoute, params: Params, signal: AbortSignal) => get(route, params, config.admin, signal),
  }
}

export type Api = ReturnType<typeof newApi>
