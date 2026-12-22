import { useEffect, useRef, useState, type FormEvent } from 'react'
import { getCurrentUser, RequestError } from './session'
import {
  changePassword,
  factors,
  login,
  loginPolicy,
  passwordPolicy,
  verifyLogin,
} from './verification'
import type { Challenge, Factor, LoginPolicy, Requirements } from './verification'
import './auth.css'

export { request, getCurrentUser, restore, logout, RequestError } from './session'
export type { User } from './session'

type CaptchaClient = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string
  remove: (id: string) => void
}

let captchaReady: Promise<CaptchaClient> | undefined
function loadCaptcha() {
  if (captchaReady) return captchaReady
  captchaReady = new Promise<CaptchaClient>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => {
      const client = (window as Window & { turnstile?: CaptchaClient }).turnstile
      if (client) resolve(client)
      else reject(new Error('验证组件不可用。'))
    }
    script.onerror = () => {
      script.remove()
      reject(new Error('验证组件加载失败。'))
    }
    document.head.appendChild(script)
  }).catch((error) => {
    captchaReady = undefined
    throw error
  })
  return captchaReady
}

function Captcha({ sitekey, setToken }: { sitekey: string; setToken: (token: string) => void }) {
  const slot = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let disposed = false
    let remove: (() => void) | undefined
    setToken('')
    const failure = () => {
      if (!disposed) {
        setFailed(true)
        setToken('')
      }
    }
    void loadCaptcha()
      .then((client) => {
        if (!slot.current || disposed) return
        const id = client.render(slot.current, {
          sitekey,
          size: slot.current.clientWidth < 300 ? 'compact' : 'flexible',
          callback: (value: string) => {
            if (!disposed) {
              setFailed(false)
              setToken(value)
            }
          },
          'error-callback': failure,
          'expired-callback': () => {
            if (!disposed) setToken('')
          },
        })
        remove = () => client.remove(id)
      })
      .catch(failure)
    return () => {
      disposed = true
      remove?.()
    }
  }, [sitekey, setToken, attempt])
  return (
    <div>
      <div ref={slot} />
      {failed && (
        <button
          type="button"
          onClick={() => {
            setFailed(false)
            retry((n) => n + 1)
          }}
        >
          重新加载人机验证
        </button>
      )}
    </div>
  )
}

function problem(error: unknown) {
  if (error instanceof RequestError) {
    if (error.status === 429) return '请求过于频繁，请稍后重试。'
    if (error.code === 'AUTH_FLOW_INVALID') return '登录验证已过期，请返回重新登录。'
    if (error.code === 'PASSKEY_RP_ID_UNAVAILABLE')
      return '该通行密钥无法在此域名使用，请换一种方式或前往旧版。'
  }
  if (error instanceof DOMException)
    return error.name === 'TimeoutError' ? '请求超时，请刷新确认状态。' : '验证已取消或无法完成。'
  if (error instanceof TypeError) return '连接失败，请检查网络后重试。'
  return error instanceof Error ? error.message : '操作未完成，请稍后重试。'
}

const labels: Record<Factor, string> = {
  password: '当前密码',
  '2fa': '动态验证码',
  passkey: '通行密钥',
  session: '当前会话',
}
function Factors({
  choices,
  selected,
  select,
}: {
  choices: Factor[]
  selected?: Factor
  select: (method: Factor) => void
}) {
  if (!selected) return <small role="alert">没有可用的验证方式，请前往旧版完成操作。</small>
  return (
    <>
      {choices.length > 1 && (
        <label>
          验证方式
          <select value={selected} onChange={(e) => select(e.target.value as Factor)}>
            {choices.map((method) => (
              <option key={method} value={method}>
                {labels[method]}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected === '2fa' && (
        <label>
          动态验证码或备用码
          <input
            name="code"
            required
            autoComplete="one-time-code"
            spellCheck={false}
            autoCapitalize="none"
          />
        </label>
      )}
      {selected === 'passkey' && <small>提交时请使用设备上的通行密钥完成验证。</small>}
    </>
  )
}

function readField(form: FormData, key: string) {
  const value = form.get(key)
  return typeof value === 'string' ? value : ''
}

function useOperation() {
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )
  function run(
    event: FormEvent<HTMLFormElement>,
    work: (form: FormData, signal: AbortSignal) => Promise<void>,
  ) {
    event.preventDefault()
    if (active.current) return
    const task = new AbortController()
    active.current = task
    setError('')
    setBusy(true)
    void work(new FormData(event.currentTarget), task.signal)
      .catch((e) => {
        if (!task.signal.aborted) setError(problem(e))
      })
      .finally(() => {
        active.current = null
        if (!task.signal.aborted) setBusy(false)
      })
  }
  return { busy, error, setError, run }
}

export function LoginForm({ onSuccess }: { onSuccess: () => void }) {
  const [status, setStatus] = useState<LoginPolicy>()
  const [attempt, retry] = useState(0)
  const [captcha, setCaptcha] = useState('')
  const [count, resetCaptcha] = useState(0)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [factor, choose] = useState<Factor>()
  const { busy, error, setError, run } = useOperation()
  useEffect(() => {
    const abort = new AbortController()
    void loginPolicy(abort.signal)
      .then((policy) => {
        if (!abort.signal.aborted) setStatus(policy)
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(problem(e))
      })
    return () => abort.abort()
  }, [attempt, setError])

  const choices = factors(challenge ?? undefined).filter(
    (method) => method === '2fa' || method === 'passkey',
  )
  const method = choices.find((item) => item === factor) ?? choices[0]
  async function submit(form: FormData, signal: AbortSignal) {
    if (challenge) {
      await verifyLogin(challenge, method, readField(form, 'code'), signal)
    } else if (status) {
      try {
        const next = await login(
          status,
          readField(form, 'username'),
          readField(form, 'password'),
          captcha,
          signal,
        )
        if (next) {
          setChallenge(next)
          return
        }
      } finally {
        if (!signal.aborted && status.turnstile_check) {
          setCaptcha('')
          resetCaptcha((n) => n + 1)
        }
      }
    } else return
    if (!signal.aborted) onSuccess()
  }
  const disabled =
    busy ||
    !status?.password_login_enabled ||
    (challenge ? !method : status.turnstile_check && !captcha)
  return (
    <form
      className="stack bgd-auth"
      method="post"
      data-testid="login-form"
      onSubmit={(event) => run(event, submit)}
    >
      {challenge ? (
        <Factors choices={choices} selected={method} select={choose} />
      ) : (
        <>
          <label>
            用户名
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              readOnly={busy}
            />
          </label>
          <label>
            密码
            <input
              name="password"
              autoComplete="current-password"
              type="password"
              required
              readOnly={busy}
            />
          </label>
          {status?.turnstile_check && status.turnstile_site_key && (
            <Captcha key={count} sitekey={status.turnstile_site_key} setToken={setCaptcha} />
          )}
          {status?.password_login_enabled === false && (
            <small role="alert">站点未启用密码登录，请前往旧版。</small>
          )}
        </>
      )}
      {error && <small role="alert">{error}</small>}
      {!status && error ? (
        <button
          type="button"
          onClick={() => {
            setError('')
            retry((n) => n + 1)
          }}
        >
          重新加载
        </button>
      ) : (
        <button className="primary" type="submit" disabled={disabled}>
          {busy ? '验证中…' : challenge ? '验证并登录' : '登录'}
          <svg
            className="ic"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 12h16m-7-7 7 7-7 7" />
          </svg>
        </button>
      )}
      {challenge ? (
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            setError('')
            setChallenge(null)
            choose(undefined)
          }}
        >
          返回账号登录
        </button>
      ) : (
        <small>账号由管理员统一分配。</small>
      )}
    </form>
  )
}

export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [user] = useState(getCurrentUser)
  const [policy, setPolicy] = useState<Requirements>()
  const [factor, choose] = useState<Factor>()
  const [message, setMessage] = useState('')
  const { busy, error, setError, run } = useOperation()
  const choices = factors(policy)
  const method = factor ?? choices[0]
  const title = user?.has_password === false ? '设置密码' : '修改密码'
  useEffect(() => {
    const popup = dialog.current!
    const abort = new AbortController()
    popup.showModal()
    if (user) {
      void passwordPolicy(user, abort.signal)
        .then((data) => {
          if (!abort.signal.aborted) setPolicy(data)
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(problem(e))
        })
    } else setError('请先登录。')
    return () => {
      abort.abort()
      popup.close()
    }
  }, [user, setError])

  async function save(form: FormData, signal: AbortSignal) {
    if (!policy || !user || !method) return
    const warning = await changePassword(
      user,
      policy,
      method,
      readField(form, 'original_password'),
      readField(form, 'password'),
      readField(form, 'confirm_password'),
      readField(form, 'code'),
      signal,
    )
    if (!signal.aborted) setMessage(warning ? '密码已更新，安全通知发送失败。' : '密码已更新。')
  }
  return (
    <dialog
      ref={dialog}
      data-testid="password-dialog"
      className="bgd-password"
      aria-labelledby="bgd-password-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
    >
      <div className="between">
        <h2 id="bgd-password-title">{title}</h2>
        <button type="button" aria-label="关闭" className="plain" onClick={onClose} disabled={busy}>
          ×
        </button>
      </div>
      {message ? (
        <div className="stack">
          <div role="status">{message}</div>
          <button type="button" className="primary" onClick={onClose}>
            完成
          </button>
        </div>
      ) : (
        <form className="bgd-auth passwordPreview" method="post" onSubmit={(e) => run(e, save)}>
          <input type="hidden" name="username" autoComplete="username" value={user?.username ?? ''} />
          {user?.has_password !== false && (
            <label>
              当前密码
              <input
                name="original_password"
                type="password"
                autoComplete="current-password"
                required
                readOnly={busy}
              />
            </label>
          )}
          <label>
            新密码
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              required
              readOnly={busy}
              placeholder="8 至 128 个字符"
            />
          </label>
          <label>
            确认新密码
            <input
              name="confirm_password"
              type="password"
              autoComplete="new-password"
              required
              readOnly={busy}
            />
          </label>
          {policy && <Factors choices={choices} selected={method} select={choose} />}
          {error && <small role="alert">{error}</small>}
          <div className="row">
            <button type="button" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button className="primary" type="submit" disabled={busy || !method}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
