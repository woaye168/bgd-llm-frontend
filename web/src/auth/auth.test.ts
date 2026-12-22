import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LoginForm, PasswordDialog } from './index'
import { getCurrentUser, logout, request, restore, signedIn } from './session'
import { changePassword, login, loginPolicy, passwordPolicy, verifyLogin } from './verification'

// All traffic terminates at this fixture. No browser profile or upstream instance.
const http = vi.fn<typeof fetch>()
const user = { id: 109, username: 'sample', display_name: 'Sample', group: 'testing', role: 1 }
const future = () => Math.floor(Date.now() / 1000) + 3600
const bundle = (value = 'first') => ({
  user,
  token_type: 'Bearer',
  access_token: value,
  access_expires_at: future(),
  session: { sid: 'sample-session' },
})
const policy = {
  password_login_enabled: true,
  password_login_encryption_enabled: false,
  turnstile_check: false,
}
const scope = 'account.password.change' as const
const requirements = {
  scope,
  methods: [{ method: 'password', available: true }],
  password_encryption_enabled: false,
}
const proof = () => ({ method: 'password', proof_token: 'single-use', scope, expires_at: future() })
const expired = vi.fn()
const call = (i: number) => http.mock.calls[i]!
const headers = (i: number) => new Headers(call(i)[1]?.headers)
const body = (i: number) => JSON.parse(String(call(i)[1]?.body))
const success = (data: unknown) => Response.json({ success: true, data })
const ok = (data: unknown) => http.mockResolvedValueOnce(success(data))
const fail = (code: string, status = 401) =>
  http.mockResolvedValueOnce(Response.json({ success: false, code, message: '模拟错误' }, { status }))

beforeEach(() => {
  const browser = new EventTarget()
  browser.addEventListener('bgd:expired', expired)
  vi.stubGlobal('window', browser)
  vi.stubGlobal('fetch', http)
})
afterEach(async () => {
  http.mockReset().mockImplementation(async () => success({}))
  await logout()
  http.mockReset()
  expired.mockReset()
  vi.unstubAllGlobals()
})

describe('浏览器会话与同源请求', () => {
  it('未登录冷启动不派发过期；网络失败不当作匿名', async () => {
    fail('AUTH_UNAUTHORIZED')
    expect(await restore()).toBeNull()
    expect(expired).not.toHaveBeenCalled()
    http.mockRejectedValueOnce(new TypeError('offline'))
    await expect(restore()).rejects.toThrow('offline')
    expect(headers(0).has('Authorization')).toBe(false)
  })
  it('只接受允许的路径，两个服务收到相同身份，不丢失顶层数据', async () => {
    signedIn(bundle())
    for (const path of [
      '//example.test/api/',
      '/other/',
      'https://example.test/api/',
      '/api/../outside',
    ]) {
      await expect(request(path)).rejects.toThrow('同源')
    }
    expect(http).not.toHaveBeenCalled()
    const full = { success: true, data: [], vendors: [{ id: 1 }], supported_endpoint: {} }
    for (const path of ['/api/pricing', '/bgd-api/summary']) {
      http.mockResolvedValueOnce(Response.json(full))
      expect(await request(path, { headers: { 'New-Api-User': '999' } })).toEqual(full)
      const i = http.mock.calls.length - 1
      expect(headers(i).get('Authorization')).toBe('Bearer first')
      expect(headers(i).get('New-Api-User')).toBe('109')
      expect(call(i)[1]).toMatchObject({
        mode: 'same-origin',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
      })
    }
    fail('BUSINESS_ERROR', 200)
    await expect(request('/api/user/self')).rejects.toMatchObject({
      message: '模拟错误',
      code: 'BUSINESS_ERROR',
    })
    fail('AUTH_INSUFFICIENT_PRIVILEGE', 403)
    await expect(request('/api/user/self')).rejects.toMatchObject({ status: 403 })
    expect(expired).not.toHaveBeenCalled()
  })
  it('并发凭据刷新合并为一次，GET 最多自动重试一次', async () => {
    signedIn(bundle())
    fail('AUTH_TOKEN_EXPIRED')
    fail('AUTH_TOKEN_EXPIRED')
    ok(bundle('next'))
    ok('a')
    ok('b')
    await Promise.all([request('/api/one'), request('/api/two')])
    expect(http.mock.calls.map((x) => x[0])).toEqual([
      '/api/one',
      '/api/two',
      '/api/user/auth/refresh',
      '/api/one',
      '/api/two',
    ])
    expect(headers(2).get('X-Auth-Session')).toBe('sample-session')
    expect(headers(4).get('Authorization')).toBe('Bearer next')
  })
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s 收到 401 不重放业务写入', async (method) => {
    signedIn(bundle())
    fail('AUTH_TOKEN_EXPIRED')
    ok(bundle('updated'))
    await expect(request('/api/example', { method })).rejects.toMatchObject({ status: 401 })
    expect(http.mock.calls.map((x) => x[0])).toEqual(['/api/example', '/api/user/auth/refresh'])
  })
  it('刷新被拒绝后清空身份，仅通知一次', async () => {
    signedIn(bundle())
    fail('AUTH_UNAUTHORIZED')
    expect(await Promise.all([restore(), restore()])).toEqual([null, null])
    expect(expired).toHaveBeenCalledTimes(1)
    expect(getCurrentUser()).toBeNull()
  })
  it('拒绝刷新时静默切换账号，旧请求不会跟随新用户', async () => {
    signedIn(bundle())
    ok({ ...bundle('other'), user: { ...user, id: 110 } })
    await restore()
    expect(getCurrentUser()).toBeNull()
    expect(expired).toHaveBeenCalledTimes(1)
  })
  it('刷新成功后同一会话再次被撤销，通知失效且不循环', async () => {
    signedIn(bundle())
    fail('AUTH_TOKEN_EXPIRED')
    ok(bundle('next'))
    fail('AUTH_SESSION_REVOKED')
    await expect(request('/api/user/self')).rejects.toMatchObject({ code: 'AUTH_SESSION_REVOKED' })
    expect(http).toHaveBeenCalledTimes(3)
    expect(expired).toHaveBeenCalledTimes(1)
    expect(getCurrentUser()).toBeNull()
  })
  it('过期前主动刷新；退出携带会话标识且失效旧请求', async () => {
    signedIn({ ...bundle(), access_expires_at: 1 })
    ok(bundle('rotated'))
    ok('done')
    await request('/api/example', { method: 'PUT' })
    expect(headers(1).get('Authorization')).toBe('Bearer rotated')
    let release!: (r: Response) => void
    http.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    ok({})
    const slow = request('/api/slow')
    await logout()
    release(success('old'))
    await expect(slow).rejects.toThrow('登录状态已更改')
    expect(headers(3).get('X-Auth-Session')).toBe('sample-session')
    expect(getCurrentUser()).toBeNull()
  })
})

describe('官方登录及验证协议', () => {
  it('表单不预填真实信息，不渲染注册入口', () => {
    const html = renderToStaticMarkup(createElement(LoginForm, { onSuccess: vi.fn() }))
    expect(html).toContain('name="username"')
    expect(html).toContain('autoComplete="current-password"')
    expect(html).not.toMatch(/注册|value=/)
    const popup = renderToStaticMarkup(createElement(PasswordDialog, { onClose: vi.fn() }))
    expect(popup).toContain('name="confirm_password"')
  })
  it('挑战未通过不签入，验证码和备用码按字符串传递', async () => {
    const conf = { ...policy, turnstile_check: true, turnstile_site_key: 'site' }
    ok(conf)
    expect(await loginPolicy()).toEqual(conf)
    await expect(login(conf, 'sample', 'x', '')).rejects.toThrow('人机验证')
    ok({
      require_verification: true,
      flow_token: 'pending',
      expires_at: future(),
      methods: [{ method: '2fa', available: true }],
    })
    const challenge = await login(conf, ' sample ', ' x ', 'captcha')
    expect(call(1)[0]).toBe('/api/user/login?turnstile=captcha')
    expect(body(1)).toEqual({ username: 'sample', password: ' x ' })
    expect(getCurrentUser()).toBeNull()
    await expect(verifyLogin({ ...challenge!, expires_at: 0 }, '2fa', '000012')).rejects.toThrow(
      '已过期',
    )
    ok(bundle())
    await verifyLogin(challenge!, '2fa', ' 000012 ')
    expect(body(2)).toEqual({ flow_token: 'pending', method: '2fa', code: '000012' })
    expect(getCurrentUser()).toEqual(user)
  })
  it('通行密钥二次验证分离登录流程标识和 WebAuthn 流程标识', async () => {
    const buffer = Uint8Array.of(251, 255, 255).buffer
    class Assertion {
      authenticatorData = buffer
      clientDataJSON = buffer
      signature = buffer
      userHandle = null
    }
    class Credential {
      type = 'public-key'
      response = new Assertion()
      id = 'synthetic'
      rawId = buffer
      getClientExtensionResults() {
        return {}
      }
    }
    const get = vi.fn(async (_options: CredentialRequestOptions) => new Credential())
    vi.stubGlobal('PublicKeyCredential', Credential)
    vi.stubGlobal('AuthenticatorAssertionResponse', Assertion)
    vi.stubGlobal('navigator', { credentials: { get } })
    const options = {
      publicKey: { challenge: '-___', allowCredentials: [{ type: 'public-key', id: '-___' }] },
    }
    ok({ flow_token: 'device', options })
    ok(bundle())
    await verifyLogin(
      {
        require_verification: true,
        expires_at: future(),
        flow_token: 'login',
        methods: [{ method: 'passkey', available: true }],
      },
      'passkey',
      '',
    )
    expect(get.mock.calls[0][0].publicKey?.challenge).toEqual(new Uint8Array(buffer))
    expect(call(0)[0]).toBe('/api/user/login/passkey/begin')
    expect(call(1)[0]).toBe('/api/user/login/passkey/finish')
    expect(body(1)).toMatchObject({
      flow_token: 'login',
      passkey_flow_token: 'device',
      credential: { rawId: '-___' },
    })
    expect(getCurrentUser()).toEqual(user)
  })
  it('配置启用加密时测试短密码和长 Unicode 密码，不回退明文', async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSA-OAEP',
        hash: 'SHA-256',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
      true,
      ['encrypt', 'decrypt'],
    )
    const public_key = btoa(
      String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))),
    )
    const conf = { ...policy, password_login_encryption_enabled: true }
    ok({})
    await expect(login(conf, 'sample', 'example', '')).rejects.toThrow('公钥')
    expect(http).toHaveBeenCalledTimes(1)
    for (const sample of ['short fixture', '长'.repeat(90)]) {
      ok({ kid: 'test', public_key })
      ok(bundle())
      await login(conf, 'sample', sample, '')
      const result = body(http.mock.calls.length - 1)
      expect(result).not.toHaveProperty('password')
      expect(result.encryption_key_id).toBe('test')
      const fields = (result.password_encrypted as string).split('.')
      const der = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
      let clear: ArrayBuffer
      if (sample.length > 80) {
        expect(fields[0]).toBe('v2')
        const raw = await crypto.subtle.decrypt(
          { name: 'RSA-OAEP', label: new TextEncoder().encode('password-v2') },
          pair.privateKey,
          der(fields[1]),
        )
        const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
        clear = await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: der(fields[2]),
            additionalData: new TextEncoder().encode('password-v2:test'),
          },
          aes,
          der(fields[3]),
        )
      } else clear = await crypto.subtle.decrypt('RSA-OAEP', pair.privateKey, der(fields[0]))
      expect(new TextDecoder().decode(clear)).toBe(sample)
    }
  })
  it('改密先验证原密码、凭据的用途与时效，再提交并应用会话轮换', async () => {
    signedIn(bundle())
    ok(requirements)
    const options = await passwordPolicy(user)
    expect(call(0)[0]).toBe('/api/verify/methods?scope=account.password.change')
    const save = () => changePassword(user, options, 'password', 'old', 'new sample', 'new sample', '')
    ok({ ...proof(), scope: 'account.password.set' })
    await expect(save()).rejects.toThrow('凭据无效')
    ok({ ...proof(), expires_at: 1 })
    await expect(save()).rejects.toThrow('凭据无效')
    ok(proof())
    ok({ ...bundle('rotated'), user: undefined, has_password: true, notification_warning: true })
    expect(await save()).toBe(true)
    expect(body(3)).toEqual({ method: 'password', scope, password: 'old' })
    expect(call(4)[0]).toBe('/api/user/self')
    expect(call(4)[1]?.method).toBe('PUT')
    expect(headers(4).get('X-Security-Proof')).toBe('single-use')
    expect(body(4)).toEqual({
      username: user.username,
      display_name: user.display_name,
      original_password: 'old',
      password: 'new sample',
    })
    ok({})
    await request('/api/self')
    expect(headers(5).get('Authorization')).toBe('Bearer rotated')
    expect(headers(5).has('X-Security-Proof')).toBe(false)
  })
})
