import { Component, lazy, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getCurrentUser, logout, restore, type User } from './auth'
import { toast, type Page, type PageProps, type Filters } from './shared'
import { Header, Landing, pages, ScrollControls, Toast, useAppearance } from './Shell'

const panels = {
  usage: lazy(() => import('./usage')),
  models: lazy(() => import('./models')),
  keys: lazy(() => import('./keys')),
}
type Route = { page: Page | 'home' | 'login'; filters: Filters }

// Cross-page selections stay in this history entry, never in query strings.
function readRoute(): Route {
  const page = location.hash.slice(1)
  if (page === 'tutorial') return { page: 'keys', filters: { tutorial: true } }
  if (page === 'usage' || page === 'models' || page === 'keys' || page === 'login')
    return { page, filters: history.state?.filters ?? {} }
  return { page: 'home', filters: {} }
}

async function readStatus() {
  const response = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw new Error('Service unavailable')
  const result = await response.json()
  if (!result.success || !result.data) throw new Error('Invalid response')
  const clock = Date.parse(response.headers.get('date') || '')
  return {
    data: result.data as PageProps['status'],
    offset: Number.isFinite(clock) ? clock - Date.now() : 0,
  }
}

class PageError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <section className="card stack" role="alert">
        页面未能加载。<button onClick={() => location.reload()}>重新加载</button>
      </section>
    ) : (
      this.props.children
    )
  }
}

export default function App({ config }: { config: PageProps['config'] }) {
  const [route, setRoute] = useState(readRoute)
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [unavailable, setUnavailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const queries = useQueryClient()
  const status = useQuery({
    queryKey: ['status'],
    queryFn: readStatus,
    staleTime: 60_000,
    refetchInterval: 300_000,
  })
  const theme = useAppearance()
  const page = route.page
  const privatePage = page !== 'login' && page !== 'home'
  const wide = privatePage && !!user
  const [instant, tick] = useState(Date.now)
  const now = Math.floor((instant + (status.data?.offset ?? 0)) / 1000)

  function go(next: Route['page'], filters: Filters = {}, replace = false) {
    history[replace ? 'replaceState' : 'pushState']({ filters }, '', '#' + next)
    setRoute({ page: next, filters })
  }
  useEffect(() => {
    const changed = () => setRoute(readRoute())
    const expired = () => {
      queries.clear()
      setUser(null)
      go('login', {}, true)
      toast('登录已过期，请重新登录')
    }
    const refresh = () => {
      if (!document.hidden) tick(Date.now())
    }
    const timer = setInterval(refresh, 60_000)
    const reload = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload()
    }
    window.addEventListener('hashchange', changed)
    window.addEventListener('popstate', changed)
    window.addEventListener('pageshow', reload)
    window.addEventListener('bgd:expired', expired)
    document.addEventListener('visibilitychange', refresh)
    restore()
      .then(setUser)
      .catch(() => {
        setUnavailable(true)
        setUser(null)
      })
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('hashchange', changed)
      window.removeEventListener('popstate', changed)
      window.removeEventListener('pageshow', reload)
      window.removeEventListener('bgd:expired', expired)
    }
  }, [queries])
  useLayoutEffect(() => {
    if (user === null && privatePage) go('login', {}, true)
    if (user && page === 'login') go('usage', {}, true)
    document.body.classList.toggle('wide', wide)
    document.body.classList.toggle('public', !wide)
    scrollTo(0, 0)
    tick(Date.now())
  }, [route, user, wide, privatePage, page])
  async function signOut() {
    if (busy) return
    setBusy(true)
    try {
      await logout()
      queries.clear()
      setUser(null)
      go('home', {}, true)
    } catch {
      toast('退出未能确认，请重试')
      setUser(getCurrentUser())
      if (!getCurrentUser()) queries.clear()
    } finally {
      setBusy(false)
    }
  }
  function signedIn() {
    const current = getCurrentUser()
    if (!current) {
      toast('登录尚未完成')
      return
    }
    setUser(current)
    setUnavailable(false)
    go('usage', {}, true)
  }
  const Panel = privatePage ? panels[page] : null
  return (
    <>
      {privatePage && user && Panel ? (
        <>
          <Header page={page} config={config} user={user} signOut={signOut} theme={theme} />
          <main className="stack" aria-label={pages[page]} key={page}>
            <PageError>
              <Suspense
                fallback={
                  <div role="status" className="muted">
                    正在载入…
                  </div>
                }
              >
                <Panel
                  user={user}
                  config={config}
                  filters={route.filters}
                  now={now}
                  navigate={go}
                  status={status.data?.data ?? {}}
                />
              </Suspense>
            </PageError>
          </main>
          <footer className="between">
            <span>© {config.name}　·　内部使用</span>
            <a href="#home">返回首页</a>
          </footer>
          <ScrollControls page={page} />
        </>
      ) : (
        <Landing
          name={config.name}
          dark={theme.dark}
          ready={user !== undefined}
          signedIn={!!user}
          login={page !== 'home'}
          healthy={status.isPending ? null : !status.isError && !unavailable}
          onSuccess={signedIn}
        />
      )}
      <Toast />
    </>
  )
}
