import { list, loadConfig, newApi, record } from './new-api.ts'
import { createApp } from './server.ts'
import { logPage } from './model-health.ts'

async function main() {
  const config = loadConfig(process.env)
  if (process.argv.includes('--verify-upstream')) {
    const api = newApi(config)
    const signal = AbortSignal.timeout(15000)
    const end_timestamp = Math.floor(Date.now() / 3600000) * 3600 - 1
    const range = { start_timestamp: end_timestamp - 3599, end_timestamp }
    list(record(await api.admin('/api/user/', { p: 1, page_size: 1 }, signal)).items)
    list(await api.admin('/api/data/flow', range, signal))
    list(await api.admin('/api/data/', range, signal))
    // Check log:read without selecting a real model or returning log contents.
    await logPage(api, { model: 'bgd-permission-check', start: end_timestamp, end: end_timestamp }, 1, 1, signal)
    console.log('New API: statistics checks passed.')
    return
  }
  const server = createApp(config)
  server.listen(8080, '0.0.0.0', () => console.log('BGD statistics listening on :8080'))
  const stop = () => server.close()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

main().catch(() => {
  console.error('Statistics service: check the fixed New API URL, server credentials and permissions.')
  process.exitCode = 1
})
