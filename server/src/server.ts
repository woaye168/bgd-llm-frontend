import { createServer } from 'node:http'
import { Failure, newApi, type Config } from './new-api.ts'
import { rangeFor, statistics } from './team.ts'

const messages: Record<number, string> = {
  400: '请选择不超过 365 天的有效日期。',
  401: '请重新登录。',
  403: '当前账号不可用。',
  404: '未找到接口。',
  405: '只支持 GET。',
  502: '团队统计暂不可用，请稍后刷新。',
  503: '统计服务繁忙，请稍后重试。',
  504: '统计查询超时，请稍后重试。',
}

export function createApp(config: Config, clock = () => Math.floor(Date.now() / 1000)) {
  const api = newApi(config)
  const stats = statistics(api, config.excluded)
  let active = 0
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    active++
    try {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET')
        throw new Failure(405)
      }
      if (req.url === '/healthz') {
        res.end('{"success":true}')
        return
      }
      if (active > 12) throw new Failure(503)
      const [path, query] = (req.url ?? '').split('?', 2)
      if (path !== '/bgd-api/team' && path !== '/bgd-api/calendar') throw new Failure(404)
      const range = rangeFor(new URLSearchParams(query), clock())
      const visible = await api.visibleModels(req.headers)
      if (res.destroyed) return
      const data = await stats(path, range, visible)
      res.end(JSON.stringify({ success: true, data }))
    } catch (error) {
      res.statusCode = error instanceof Failure ? error.status : 502
      res.end(JSON.stringify({ success: false, message: messages[res.statusCode] }))
    } finally {
      active--
    }
  })
  server.maxConnections = 128
  return server
}
