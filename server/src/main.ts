import { list, loadConfig, newApi, record } from './new-api.ts'
import { createApp } from './server.ts'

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
    console.log('New API: team aggregation routes accessible.')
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
