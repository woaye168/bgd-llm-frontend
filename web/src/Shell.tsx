import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LoginForm, PasswordDialog } from './auth'
import { Icon, type PageProps } from './shared'
import { startWave } from './wave.js'

const themeStore = 'bgd-llm:appearance'
const choices = ['system', 'light', 'dark']
const scheme = matchMedia('(prefers-color-scheme: dark)')
export function useAppearance() {
  const [mode, setMode] = useState(() => {
    try {
      return Math.max(0, choices.indexOf(localStorage.getItem(themeStore) || ''))
    } catch {
      return 0
    }
  })
  const [systemDark, setSystemDark] = useState(scheme.matches)
  const dark = mode === 2 || (mode === 0 && systemDark)
  useEffect(() => {
    const changed = () => setSystemDark(scheme.matches)
    scheme.addEventListener('change', changed)
    return () => scheme.removeEventListener('change', changed)
  }, [])
  useLayoutEffect(() => {
    document.body.classList.toggle('dark', dark)
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [dark])
  return {
    mode,
    dark,
    cycle() {
      const next = (mode + 1) % 3
      setMode(next)
      try {
        localStorage.setItem(themeStore, choices[next])
      } catch {
        /* storage is optional */
      }
    },
  }
}

function Wave({ ambient = false, dark }: { ambient?: boolean; dark: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => startWave(canvas.current!, ambient) ?? undefined, [ambient, dark])
  return (
    <div className="art" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  )
}

export function Landing({
  login,
  name,
  dark,
  ready,
  healthy,
  signedIn,
  onSuccess,
}: {
  login: boolean
  name: string
  dark: boolean
  ready: boolean
  healthy: boolean | null
  signedIn: boolean
  onSuccess: () => void
}) {
  return (
    <main className="landing">
      {login ? (
        <>
          <div className="card stack login">
            <div>
              <a className="eyebrow blue returnHome" href="#home" title="返回首页">
                <Icon name="back" /> {name}
              </a>
              <h1>欢迎回来</h1>
              <p>登录您的账号</p>
            </div>
            {ready ? (
              <LoginForm onSuccess={onSuccess} />
            ) : (
              <small role="status">正在确认登录状态…</small>
            )}
          </div>
          <Wave ambient dark={dark} />
        </>
      ) : (
        <section className="hero">
          <Wave dark={dark} />
          <div className="eyebrow blue">{location.host.toUpperCase()}</div>
          <h1 className={name.startsWith('B') ? 'brand-leading-b' : undefined}>{name}</h1>
          <p>把希望的种子撒向世界，相信光！</p>
          <a className="btn primary" href={signedIn ? '#usage' : '#login'}>
            进入控制台 <Icon name="arrow" />
          </a>
          <div className="hero-notice small muted">
            <i
              className="dot"
              role="img"
              aria-label={healthy === null ? '正在连接' : healthy ? '服务运行正常' : '暂时无法连接'}
              style={{ color: healthy ? 'var(--good)' : 'var(--muted)' }}
            />
            <span>内部系统，请勿外传和外借</span>
          </div>
        </section>
      )}
    </main>
  )
}

const labels = ['跟随系统', '浅色模式', '深色模式']
function Theme({ theme }: { theme: ReturnType<typeof useAppearance> }) {
  const { mode, cycle } = theme
  const title = `${labels[mode]} · 点击切换为${labels[(mode + 1) % 3]}`
  return (
    <button
      id="themeButton"
      className="plain"
      title={title}
      aria-label={title}
      data-mode={choices[mode]}
      onClick={cycle}
    >
      {mode ? (
        <Icon name={mode === 1 ? 'sun' : 'moon'} />
      ) : (
        <svg
          className="ic"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M10.5 6.2a5.8 5.8 0 0 0 0 11.6ZM10.5 1.6v1.9M10.5 20.5v1.9M1 12h1.5M3.5 4.8l1.4 1.4M3.5 19.2l1.4-1.4" />
          <path
            d="M13.3 2.7a9.4 9.4 0 0 1 0 18.6 12.3 12.3 0 0 0 0-18.6Z"
            fill="currentColor"
            strokeWidth="1.05"
          />
        </svg>
      )}
    </button>
  )
}

export const pages = { usage: '概览', models: '模型', keys: '密钥' }
export function Header({
  user,
  page,
  theme,
  config,
  signOut,
}: {
  user: PageProps['user']
  page: string
  theme: ReturnType<typeof useAppearance>
  config: PageProps['config']
  signOut: () => void
}) {
  const [password, setPassword] = useState(false)
  const account = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null)
  const name = user.display_name || user.username
  const close = () => panel.current?.hidePopover()
  useEffect(() => {
    const el = panel.current!
    function position() {
      const rect = account.current!.getBoundingClientRect()
      el.style.right = Math.max(8, document.documentElement.clientWidth - rect.right) + 'px'
      el.style.top = Math.ceil(rect.bottom + 11) + 'px'
    }
    el.addEventListener('beforetoggle', position)
    window.addEventListener('resize', close)
    return () => {
      el.removeEventListener('beforetoggle', position)
      window.removeEventListener('resize', close)
    }
  }, [])
  useEffect(close, [page])
  return (
    <>
      <header>
        <div>
          <a className="logo" href="#usage">
            <img src="/bgd.svg" alt="" />
            <span className="word">
              {config.name === 'BGD-LLM' ? (
                <>
                  BGD<i>-</i>
                  <b>LLM</b>
                </>
              ) : (
                config.name
              )}
            </span>
          </a>
          <nav>
            {Object.entries(pages).map(([key, title], i) => (
              <a
                key={key}
                href={'#' + key}
                className={page === key ? 'on' : ''}
                aria-current={page === key ? 'page' : undefined}
              >
                <Icon name={['chart', 'model', 'key'][i]} />
                {title}
              </a>
            ))}
            {config.legacy && (
              <a href={config.legacy} target="_blank" rel="noopener noreferrer">
                旧版 ↗
              </a>
            )}
          </nav>
          <span className="grow" />
          <Theme theme={theme} />
          <button
            ref={account}
            id="accountButton"
            className="plain"
            aria-label={`个人账号，${name}`}
            aria-controls="accountPanel"
            popoverTarget="accountPanel"
          >
            <span className="avatar">{Array.from(name).at(-1)}</span>
            <span className="desktop">{name}</span>
            <Icon name="down" />
          </button>
          <div id="accountPanel" ref={panel} role="group" aria-label="个人账号" popover="auto">
            <button
              onClick={() => {
                close()
                setPassword(true)
              }}
            >
              <Icon name="lock" />
              修改密码
            </button>
            {config.legacy && (
              <a href={config.legacy} target="_blank" rel="noopener noreferrer" onClick={close}>
                <Icon name="out" />
                前往旧版
              </a>
            )}
            <hr />
            <button
              className="signOut"
              onClick={() => {
                close()
                signOut()
              }}
            >
              <Icon name="signOut" />
              退出
            </button>
          </div>
        </div>
      </header>
      {password && <PasswordDialog onClose={() => setPassword(false)} />}
    </>
  )
}

export function ScrollControls({ page }: { page: string }) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const header = document.querySelector('header')!,
      main = document.querySelector('main')!,
      top = button.current!
    function sync() {
      const distance = document.documentElement.scrollHeight - innerHeight,
        offset = header.offsetHeight + 8
      document.body.style.setProperty('--navOffset', offset + 'px')
      top.style.setProperty(
        '--progress',
        String(Math.min(100, (100 * scrollY) / Math.max(1, distance))),
      )
      top.hidden =
        distance < 100 || scrollY < Math.min(distance * 0.8, Math.max(320, innerHeight * 0.65))
      const pager = main.querySelector<HTMLElement>('.pager'),
        row = main.querySelector('#records tbody tr,.kBody .kRecord')
      const bar = main.querySelector('#toolbar')
      bar?.classList.toggle('stuck', bar.getBoundingClientRect().top <= offset + 1)
      if (pager) {
        document.body.style.setProperty('--dock', Math.max(52, pager.offsetHeight) + 'px')
        pager.classList.toggle(
          'pinned',
          !!row && row.getBoundingClientRect().bottom + pager.offsetHeight + 16 <= innerHeight,
        )
      }
      header.classList.toggle('raised', scrollY > 2)
    }
    const observer = new ResizeObserver(sync)
    observer.observe(header)
    observer.observe(main)
    window.addEventListener('scroll', sync, { passive: true })
    window.addEventListener('resize', sync)
    sync()
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
      document.body.style.removeProperty('--dock')
    }
  }, [page])
  return (
    <button
      ref={button}
      id="toTop"
      hidden
      aria-label="回到顶部"
      title="回到顶部"
      onClick={() =>
        scrollTo({
          top: 0,
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        })
      }
    >
      <svg
        viewBox="0 0 40 40"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="20" cy="20" r="18" strokeOpacity=".1" />
        <circle className="scrollArc" cx="20" cy="20" r="18" pathLength="100" strokeWidth="1.8" />
        <path d="M13.8 22.4 20 16.2l6.2 6.2" strokeWidth="2.2" />
      </svg>
    </button>
  )
}

export function Toast() {
  const [message, set] = useState('')
  useEffect(() => {
    let timer: number
    function show(event: Event) {
      set((event as CustomEvent<string>).detail)
      clearTimeout(timer)
      timer = window.setTimeout(() => set(''), 2500)
    }
    window.addEventListener('bgd:toast', show)
    return () => {
      window.removeEventListener('bgd:toast', show)
      clearTimeout(timer)
    }
  }, [])
  return (
    <div hidden={!message} role="status" id="toast">
      {message}
    </div>
  )
}
