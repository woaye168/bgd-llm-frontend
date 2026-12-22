import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './design.css'
import './app.css'
import { loadConfig } from './config'
import App from './App'

const app = createRoot(document.getElementById('app')!)
const queries = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: false, refetchOnWindowFocus: true },
    mutations: { retry: false },
  },
})
loadConfig()
  .then((config) => {
    document.title = config.name
    app.render(
      <QueryClientProvider client={queries}>
        <App config={config} />
      </QueryClientProvider>,
    )
  })
  .catch(() =>
    app.render(
      <main className="stack">
        <h1>站点配置不可用</h1>
        <p>请检查公开配置与旧版站点地址。</p>
        <button onClick={() => location.reload()}>重试</button>
      </main>,
    ),
  )
