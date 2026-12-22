import { acceptRotation, getCurrentUser, json, post, request, signedIn } from './session'
import type { Bundle, Envelope, Rotation, User } from './session'

export type LoginPolicy = {
  password_login_enabled: boolean
  password_login_encryption_enabled: boolean
  turnstile_check: boolean
  turnstile_site_key?: string
}
export type Factor = 'password' | '2fa' | 'passkey' | 'session'
type Options = { methods: { method: string; available: boolean }[] }
export type Challenge = Options & { require_verification: true; flow_token: string; expires_at: number }
type Scope = 'account.password.change' | 'account.password.set'
export type Requirements = Options & { scope: Scope; password_encryption_enabled: boolean }
type Proof = { proof_token: string; expires_at: number; method: Factor; scope: Scope }

function secureOnly() {
  if (globalThis.isSecureContext === false) throw new Error('请通过 HTTPS 访问控制台。')
}

function bytes(encoded: string) {
  return Uint8Array.from(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
    c.charCodeAt(0),
  )
}

function base64(buffer: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
}

function webauthnValue(buffer: ArrayBuffer) {
  return base64(buffer).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

// rc.53 accepts RSA-OAEP/SHA-256 directly, or its v2 envelope for longer
// UTF-8 input. Use native Web Crypto only; encryption errors never downgrade.
async function passwordFields(value: string, enabled: boolean, signal?: AbortSignal) {
  if (enabled === false) return { password: value }
  if (!enabled || !globalThis.crypto?.subtle)
    throw new Error('无法使用安全登录，请检查站点配置或浏览器。')
  const key = await json<Envelope<{ public_key: string; kid: string }>>(
    '/api/user/login/encryption-key',
    { signal },
  )
  const { public_key, kid } = key.data ?? {}
  if (!public_key || !kid) throw new Error('登录公钥不可用。')
  const der = bytes(public_key.replace(/-----[^-]+-----|\s/g, ''))
  const api = crypto.subtle
  const rsa = await api.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, [
    'encrypt',
  ])
  const utf8 = new TextEncoder()
  const input = utf8.encode(value)
  const capacity = (rsa.algorithm as RsaHashedKeyAlgorithm).modulusLength / 8 - 66
  let encrypted: string
  if (input.length <= capacity) {
    encrypted = base64(await api.encrypt('RSA-OAEP', rsa, input))
  } else {
    const material = crypto.getRandomValues(new Uint8Array(32))
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const aes = await api.importKey('raw', material, 'AES-GCM', false, ['encrypt'])
    const body = await api.encrypt(
      { name: 'AES-GCM', iv, additionalData: utf8.encode('password-v2:' + kid) },
      aes,
      input,
    )
    const wrapped = await api.encrypt(
      { name: 'RSA-OAEP', label: utf8.encode('password-v2') },
      rsa,
      material,
    )
    encrypted = `v2.${base64(wrapped)}.${base64(iv.buffer)}.${base64(body)}`
  }
  return { encryption_key_id: kid, password_encrypted: encrypted }
}

type AssertionOptions = Omit<PublicKeyCredentialRequestOptions, 'challenge' | 'allowCredentials'> & {
  challenge: string
  allowCredentials?: (Omit<PublicKeyCredentialDescriptor, 'id'> & { id: string })[]
}
type Begin = {
  flow_token: string
  options: {
    publicKey?: AssertionOptions
    PublicKey?: AssertionOptions
    response?: AssertionOptions
    Response?: AssertionOptions
  }
}

async function assertion(data: Begin, signal?: AbortSignal) {
  const opts = data.options
  const fields = opts?.publicKey ?? opts?.PublicKey ?? opts?.response ?? opts?.Response
  if (!fields?.challenge || !data.flow_token) throw new Error('通行密钥请求无效，请重新验证。')
  const key = await navigator.credentials.get({
    signal,
    publicKey: {
      ...fields,
      challenge: bytes(fields.challenge),
      allowCredentials: fields.allowCredentials?.map((item) => ({ ...item, id: bytes(item.id) })),
    },
  })
  if (
    !(key instanceof PublicKeyCredential) ||
    !(key.response instanceof AuthenticatorAssertionResponse)
  ) {
    throw new Error('通行密钥验证已取消。')
  }
  const { clientDataJSON, authenticatorData, signature, userHandle } = key.response
  return {
    type: key.type,
    id: key.id,
    rawId: webauthnValue(key.rawId),
    authenticatorAttachment: key.authenticatorAttachment,
    clientExtensionResults: key.getClientExtensionResults(),
    response: {
      clientDataJSON: webauthnValue(clientDataJSON),
      authenticatorData: webauthnValue(authenticatorData),
      signature: webauthnValue(signature),
      userHandle: userHandle ? webauthnValue(userHandle) : null,
    },
  }
}

export function factors(options?: Options): Factor[] {
  const methods: Factor[] = ['password', '2fa', 'passkey', 'session']
  return methods.filter(
    (method) =>
      (method !== 'passkey' || !!globalThis.PublicKeyCredential) &&
      options?.methods?.some((m) => m.available && m.method === method),
  )
}

export async function loginPolicy(signal?: AbortSignal) {
  const { data } = await json<Envelope<LoginPolicy>>('/api/status', { signal })
  if (
    typeof data?.password_login_enabled !== 'boolean' ||
    typeof data.password_login_encryption_enabled !== 'boolean'
  ) {
    throw new Error('账号登录配置不完整。')
  }
  if (data.turnstile_check && !data.turnstile_site_key) throw new Error('站点未配置人机验证。')
  return data
}

export async function login(
  policy: LoginPolicy,
  username: string,
  password: string,
  captcha: string,
  signal?: AbortSignal,
) {
  secureOnly()
  if (!policy.password_login_enabled) throw new Error('站点未开启账号密码登录。')
  if (policy.turnstile_check && !captcha) throw new Error('请先完成人机验证。')
  const fields = await passwordFields(password, policy.password_login_encryption_enabled, signal)
  const url =
    '/api/user/login' + (policy.turnstile_check ? `?turnstile=${encodeURIComponent(captcha)}` : '')
  const { data } = await json<Envelope<Bundle | Challenge>>(
    url,
    post({ username: username.trim(), ...fields }, signal),
  )
  signal?.throwIfAborted()
  if (data && 'require_verification' in data) {
    if (!data.flow_token || !Array.isArray(data.methods) || !Number.isFinite(data.expires_at))
      throw new Error('二次验证响应不完整。')
    return data
  }
  signedIn(data)
  return null
}

export async function verifyLogin(
  challenge: Challenge,
  method: Factor,
  code: string,
  signal?: AbortSignal,
) {
  secureOnly()
  if (!(challenge.expires_at * 1000 > Date.now())) throw new Error('登录验证已过期，请返回重新登录。')
  if (!factors(challenge).includes(method)) throw new Error('该验证方式不可用。')
  const flow_token = challenge.flow_token
  let result: Envelope<Bundle>
  if (method === 'passkey') {
    const { data } = await json<Envelope<Begin>>(
      '/api/user/login/passkey/begin',
      post({ flow_token }, signal),
    )
    const credential = await assertion(data, signal)
    result = await json(
      '/api/user/login/passkey/finish',
      post({ flow_token, passkey_flow_token: data.flow_token, credential }, signal),
    )
  } else if (method === '2fa' && code.trim()) {
    result = await json(
      '/api/user/login/verify',
      post({ flow_token, method, code: code.trim() }, signal),
    )
  } else throw new Error('请填写验证码。')
  signal?.throwIfAborted()
  signedIn(result.data)
}

function passwordScope(user: User): Scope {
  return user.has_password === false ? 'account.password.set' : 'account.password.change'
}

export async function passwordPolicy(user: User, signal?: AbortSignal) {
  const scope = passwordScope(user)
  const { data } = await request<Envelope<Requirements>>(`/api/verify/methods?scope=${scope}`, {
    signal,
  })
  if (data?.scope !== scope || !Array.isArray(data.methods)) throw new Error('无法确认改密验证方式。')
  return data
}

export async function changePassword(
  user: User,
  policy: Requirements,
  method: Factor,
  original: string,
  password: string,
  confirmation: string,
  code: string,
  signal?: AbortSignal,
) {
  secureOnly()
  const scope = passwordScope(user)
  if (user.id !== getCurrentUser()?.id || policy.scope !== scope || !factors(policy).includes(method))
    throw new Error('请重新打开修改密码窗口。')
  if (scope === 'account.password.change' && !original) throw new Error('请输入当前密码。')
  if (password !== confirmation) throw new Error('两次输入的新密码不一致。')
  if (password === original) throw new Error('新密码不能与当前密码相同。')
  const size = Array.from(password).length
  if (size < 8 || size > 128) throw new Error('新密码长度应为 8 至 128 个字符。')
  let verified: Envelope<Proof>
  if (method === 'passkey') {
    const { data } = await request<Envelope<Begin>>(
      '/api/user/passkey/verify/begin',
      post({ scope }, signal),
    )
    const credential = await assertion(data, signal)
    verified = await request(
      '/api/user/passkey/verify/finish',
      post({ flow_token: data.flow_token, credential }, signal),
    )
  } else {
    if (method === '2fa' && !code.trim()) throw new Error('请输入验证码。')
    const fields =
      method === 'password'
        ? await passwordFields(original, policy.password_encryption_enabled, signal)
        : method === '2fa'
          ? { code: code.trim() }
          : {}
    verified = await request('/api/verify', post({ method, scope, ...fields }, signal))
  }
  const proof = verified.data
  if (
    !proof?.proof_token ||
    proof.method !== method ||
    proof.scope !== scope ||
    !(proof.expires_at * 1000 > Date.now())
  ) {
    throw new Error('验证凭据无效或已过期，请重新验证。')
  }
  // rc.53 expects the profile fields and original_password in this HTTPS PUT,
  // even when the password proof used encrypted login fields.
  const result = await request<Envelope<Rotation & { notification_warning?: boolean }>>(
    '/api/user/self',
    {
      method: 'PUT',
      headers: { 'X-Security-Proof': proof.proof_token },
      signal,
      body: JSON.stringify({
        username: user.username,
        display_name: user.display_name,
        password,
        original_password: original,
      }),
    },
  )
  acceptRotation(user, result.data)
  return result.data.notification_warning
}
