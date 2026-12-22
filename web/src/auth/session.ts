export interface User {
  id: number
  username: string
  display_name: string
  group: string
  role: number
  has_password?: boolean
  status?: number
  quota?: number
  used_quota?: number
  request_count?: number
}

export type Envelope<T> = { success: boolean; data: T; message?: string; code?: string }
export interface Rotation {
  access_token: string
  token_type: string
  access_expires_at: number
  session: { sid: string }
}
export type Bundle = Rotation & { user: User }

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message)
  }
}

// Never export the bearer or persist the bundle. Only the upstream HttpOnly
// cookie can restore it. Epochs invalidate all responses from a previous login.
let auth: Bundle | null = null
let epoch = 0
let pending: Promise<User | null> | undefined
let leaving: Promise<void> | undefined
let peers: BroadcastChannel | undefined

export function getCurrentUser(): User | null {
  return auth?.user ?? null
}

function invalidate(announce: boolean) {
  const wasSignedIn = auth !== null
  epoch++
  auth = null
  pending = undefined
  if (wasSignedIn && announce) window.dispatchEvent(new Event('bgd:expired'))
}

function checkEpoch(expected: number) {
  if (expected !== epoch) throw new Error('登录状态已更改，请重新打开页面。')
}

function listenForChange() {
  if (peers || typeof window === 'undefined' || !window.BroadcastChannel) return
  try {
    const channel = new window.BroadcastChannel('bgd-llm:session')
    channel.onmessage = ({ data }) => {
      if (data === 'changed') invalidate(true)
    }
    peers = channel
  } catch {
    // Storage-disabled browsers still have server-side session checks.
  }
}

function validatePath(path: string) {
  const allowed = /^\/(?:api|bgd-api)\//
  if (
    !allowed.test(path) ||
    /[\\#\u0000-\u001f]/.test(path) ||
    !allowed.test(new URL(path, 'https://local.invalid').pathname)
  ) {
    throw new Error('只允许访问同源控制台接口。')
  }
}

export function post(body: unknown, signal?: AbortSignal): RequestInit {
  return { method: 'POST', body: JSON.stringify(body), signal }
}

export async function json<T>(path: string, init: RequestInit = {}): Promise<T> {
  validatePath(path)
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const timer = AbortSignal.timeout(30_000)
  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal: init.signal ? AbortSignal.any([timer, init.signal]) : timer,
  })
  const result: unknown = await response.json().catch(() => null)
  const valid = result !== null && typeof result === 'object' && !Array.isArray(result)
  const payload = valid ? (result as Partial<Envelope<unknown>>) : null
  if (!response.ok || !payload || payload.success === false) {
    const fallback =
      response.status === 429 ? '请求过于频繁，请稍后再试。' : `接口请求失败（${response.status}）`
    const message = typeof payload?.message === 'string' ? payload.message : ''
    throw new RequestError(message || fallback, response.status, payload?.code)
  }
  return result as T
}

function validateBundle(data: Bundle) {
  const user = data?.user
  if (
    !user ||
    !Number.isSafeInteger(user.id) ||
    user.id < 1 ||
    typeof user.username !== 'string' ||
    !user.username ||
    typeof data.session?.sid !== 'string' ||
    !data.session.sid ||
    data.token_type !== 'Bearer' ||
    typeof data.access_token !== 'string' ||
    !data.access_token ||
    !Number.isFinite(data.access_expires_at) ||
    data.access_expires_at <= 0
  ) {
    throw new Error('服务器未返回有效的登录信息。')
  }
}

export function signedIn(bundle: Bundle) {
  validateBundle(bundle)
  invalidate(false)
  auth = bundle
  listenForChange()
  peers?.postMessage('changed')
}

export function acceptRotation(previous: User, next: Rotation) {
  if (!auth || auth.user.id !== previous.id) throw new Error('当前登录身份已改变。')
  const bundle = { ...next, user: { ...auth.user, has_password: true } }
  try {
    validateBundle(bundle)
    if (auth.session.sid !== bundle.session.sid) throw new Error('会话已改变。')
  } catch {
    invalidate(true)
    throw new Error('已保存密码，请重新登录。')
  }
  auth = bundle
  peers?.postMessage('changed')
}

function identity(bundle: Bundle, init?: HeadersInit) {
  const headers = new Headers(init)
  headers.set('Authorization', `Bearer ${bundle.access_token}`)
  headers.set('New-Api-User', String(bundle.user.id))
  return headers
}

async function renew(expected: number, previous: Bundle | null, retry = true): Promise<User | null> {
  const headers = new Headers()
  if (previous) headers.set('X-Auth-Session', previous.session.sid)
  try {
    const result = await json<Envelope<Bundle>>('/api/user/auth/refresh', { method: 'POST', headers })
    checkEpoch(expected)
    validateBundle(result.data)
    if (
      previous &&
      (previous.user.id !== result.data.user.id || previous.session.sid !== result.data.session.sid)
    ) {
      invalidate(true)
      return null
    }
    if (auth === previous) auth = result.data
    return getCurrentUser()
  } catch (error) {
    checkEpoch(expected)
    if (auth !== previous) return getCurrentUser()
    if (error instanceof RequestError) {
      if (retry && error.status === 409 && error.code === 'AUTH_REFRESH_RACE') {
        await new Promise((resolve) => setTimeout(resolve, 180))
        checkEpoch(expected)
        return renew(expected, previous, false)
      }
      if (error.status === 401 || error.code === 'AUTH_SESSION_MISMATCH') {
        invalidate(true)
        return null
      }
    }
    throw error
  }
}

export function restore(): Promise<User | null> {
  if (leaving) return leaving.then(() => null)
  listenForChange()
  if (!pending) {
    const inFlight = renew(epoch, auth).finally(() => {
      if (pending === inFlight) pending = undefined
    })
    pending = inFlight
  }
  return pending
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  validatePath(path)
  const verb = (init.method ?? 'GET').toUpperCase()
  if (!auth && path === '/api/status' && verb === 'GET') return json<T>(path, init)
  if (!auth || leaving) throw new Error('请先登录。')
  const expected = epoch
  if (pending || auth.access_expires_at * 1000 < Date.now() + 30_000) await restore()
  checkEpoch(expected)
  const execute = async (bundle: Bundle) => {
    const response = await json<T>(path, { ...init, headers: identity(bundle, init.headers) })
    checkEpoch(expected)
    return response
  }
  const initial = auth
  try {
    return await execute(initial)
  } catch (error) {
    checkEpoch(expected)
    if (!(error instanceof RequestError) || error.status !== 401 || leaving) throw error
    if (
      error.code &&
      ![
        'AUTH_TOKEN_EXPIRED',
        'AUTH_UNAUTHORIZED',
        'AUTH_SESSION_REVOKED',
        'AUTH_USER_DISABLED',
        'AUTH_USER_INVALID',
      ].includes(error.code)
    )
      throw error
    if (auth === initial) await restore()
    // Never replay a mutation, even if the upstream returned 401.
    if (!auth || epoch !== expected || (verb !== 'GET' && verb !== 'HEAD')) throw error
    const afterRefresh = auth
    try {
      return await execute(afterRefresh)
    } catch (second) {
      if (
        second instanceof RequestError &&
        second.status === 401 &&
        auth === afterRefresh &&
        [
          'AUTH_SESSION_REVOKED',
          'AUTH_USER_DISABLED',
          'AUTH_USER_INVALID',
          'AUTH_UNAUTHORIZED',
        ].includes(second.code ?? '')
      ) {
        invalidate(true)
      }
      throw second
    }
  }
}

export function logout(): Promise<void> {
  if (leaving) return leaving
  if (!auth) {
    invalidate(false)
    return Promise.resolve()
  }
  const expected = epoch
  leaving = (async () => {
    if (pending) await pending.catch(() => undefined)
    if (!auth || expected !== epoch) return
    const headers = identity(auth)
    headers.set('X-Auth-Session', auth.session.sid)
    try {
      await json('/api/user/auth/logout', { method: 'POST', headers })
    } catch (error) {
      if (error instanceof RequestError && error.code === 'AUTH_SESSION_MISMATCH' && expected === epoch)
        invalidate(true)
      throw error
    }
    if (expected === epoch) {
      invalidate(false)
      peers?.postMessage('changed')
    }
  })().finally(() => {
    leaving = undefined
  })
  return leaving
}
