import { Failure, integer, list, record, valid, type Api } from './new-api.ts'
import { rangeFor, shortCache, type activeRoster } from './team.ts'

const PAGE_SIZE = 100
const MAX_PAGES = 3
const SAMPLE_SIZE = 50
type Query = { model: string; start: number; end: number }
type Sample = {
  time: number
  state: 'success' | 'failure' | 'interrupted' | 'unknown'
  firstMs?: number
  tps?: number
  durationSec?: number
  reason?: string
}
type Row = Record<string, unknown>

export function healthQuery(params: URLSearchParams, now: number): Query {
  const model = params.get('model')
  // rc.53 treats a literal % as a LIKE query. An underscore alone is literal.
  if (params.size !== 3 || !model?.trim() || model.length > 512 || model.includes('%')) throw new Failure(400)
  params.delete('model')
  return { model, ...rangeFor(params, now, 'second') }
}

export async function logPage(api: Api, query: Query, p: number, size: number, signal: AbortSignal) {
  const page = record(
    await api.admin(
      '/api/log/',
      {
        type: 0,
        model_name: query.model,
        start_timestamp: query.start,
        end_timestamp: query.end,
        p,
        page_size: size,
      },
      signal,
    ),
  )
  const total = integer(page.total)
  const items = page.items === null && !total ? [] : list(page.items)
  valid(items.length <= size && (page.page === undefined || page.page === p))
  valid(page.page_size === undefined || page.page_size === size)
  return { total, items }
}

function fields(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {}
}

function metadata(value: unknown): Row {
  if (typeof value !== 'string') return fields(value)
  try {
    return fields(JSON.parse(value))
  } catch {
    return {}
  }
}

const businessCodes = new Set([
  'invalid_request',
  'invalid_request_error',
  'invalid_argument',
  'context_length_exceeded',
  'sensitive_words_detected',
  'prompt_blocked',
  'content_filter',
  'content_policy_violation',
  'safety',
])

function classify(row: Row, other: Row): Pick<Sample, 'state' | 'reason'> | null {
  const stream = fields(other.stream_status)
  const outcome = stream.response_status
  const end = stream.end_reason
  const events = fields(other.admin_info).request_policy
  const last = Array.isArray(events) ? fields(events.at(-1)) : {}
  const action = fields(last.decision).action
  const code = other.error_code ?? last.error_code ?? stream.incomplete_reason
  const status = other.status_code ?? last.status
  const unknown = { state: 'unknown', reason: '结果未确认' } as const

  // Ignore client disconnects and business refusals, including all attempts
  // belonging to that request. They are not evidence of model instability.
  if (end === 'client_gone' || outcome === 'cancelled' || status === 499 || end === 'ping_fail') return null
  if (
    (typeof code === 'string' && (businessCodes.has(code) || code.startsWith('violation_fee.'))) ||
    (typeof status === 'number' && [400, 405, 409, 413, 415, 422].includes(status)) ||
    (last.error_source === 'local' &&
      (code === 'insufficient_user_quota' || code === 'pre_consume_token_quota_failed'))
  )
    return null
  // A per-channel error may precede a successful retry. Only a final policy
  // decision can turn such a log into a confirmed request failure.
  if (action === 'retry') return unknown
  if (row.type === 5) {
    if (
      action === 'stop' &&
      typeof status === 'number' &&
      (status === 429 || (status >= 500 && status <= 599))
    )
      return { state: 'failure', reason: '请求失败' }
    return unknown
  }
  if (other.empty_failure === true) return { state: 'failure', reason: '请求失败' }
  if (
    outcome === 'failed' ||
    end === 'timeout' ||
    end === 'scanner_error' ||
    end === 'panic' ||
    (stream.status === 'error' && positive(stream.error_count))
  ) {
    if (row.is_stream !== false && (positive(other.frt) || positive(row.completion_tokens)))
      return { state: 'interrupted', reason: '生成异常中断' }
    return { state: 'failure', reason: '请求失败' }
  }
  if (action === 'stop' || stream.end_error || stream.error_count || (outcome && outcome !== 'completed'))
    return unknown
  if (stream.status === 'ok' && (end === 'done' || end === 'eof')) return { state: 'success' }
  if (action === 'success' && !other.stream_status) return { state: 'success' }
  return unknown
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER
}

function sampleFor(row: Row, time: number): Sample | null {
  const other = metadata(row.other)
  const result = classify(row, other)
  if (!result) return null
  const sample: Sample = { time, ...result }
  if (sample.state === 'unknown') return sample
  if (positive(row.use_time)) sample.durationSec = row.use_time
  if (row.type !== 2) return sample
  if (row.is_stream !== false && positive(other.frt)) sample.firstMs = other.frt
  // use_time is whole seconds, including startup. Neither it nor policy elapsed
  // time is a generation interval; accept only an explicit speed or generation ms.
  if (positive(other.tps)) sample.tps = other.tps
  else if (positive(other.generation_ms) && positive(row.completion_tokens)) {
    const speed = (row.completion_tokens * 1000) / other.generation_ms
    if (positive(speed)) sample.tps = speed
  }
  return sample
}

function summarize(samples: Sample[]) {
  const successes = samples.filter((sample) => sample.state === 'success')
  const count = samples.filter((sample) => sample.state !== 'unknown').length
  function mean(field: 'firstMs' | 'tps') {
    const values = successes.map((sample) => sample[field]).filter(positive)
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
  }
  return {
    successRate: count ? (100 * successes.length) / count : null,
    firstMs: mean('firstMs'),
    tps: mean('tps'),
  }
}

async function collect(api: Api, query: Query, members: ReadonlyMap<number, unknown>) {
  const signal = AbortSignal.timeout(12000)
  const requests = new Map<string, Sample | null>()
  const included = () => [...requests.values()].filter((sample) => sample !== null)
  const ids = new Set<number>()
  let total: number | undefined
  let read = 0
  let stable = true
  for (let p = 1; p <= MAX_PAGES; p++) {
    const page = await logPage(api, query, p, PAGE_SIZE, signal)
    total ??= page.total
    if (total !== page.total || page.items.length !== Math.min(PAGE_SIZE, total - read)) stable = false
    for (const item of page.items) {
      const row = record(item)
      read++
      if (row.id !== undefined) {
        const id = integer(row.id, 1)
        if (ids.has(id)) {
          stable = false
          continue
        }
        ids.add(id)
      } else if (total > PAGE_SIZE) stable = false
      if (row.model_name !== query.model || (row.type !== 2 && row.type !== 5)) continue
      const time = integer(row.created_at)
      if (time < query.start || time > query.end || !members.has(integer(row.user_id)) || row.group === '')
        continue
      const id =
        typeof row.request_id === 'string' && row.request_id.trim()
          ? `${row.user_id}:${row.request_id}`
          : `row:${read}`
      // The upstream order is newest first. Keep the latest conclusive result
      // across pages, never an earlier retry instead of the settled request.
      const previous = requests.get(id)
      if (previous !== undefined && previous?.state !== 'unknown') continue
      const sample = sampleFor(row, time)
      if (!previous || sample?.state !== 'unknown') requests.set(id, sample)
    }
    if (read >= total || !page.items.length) break
    if (total > MAX_PAGES * PAGE_SIZE && included().length >= SAMPLE_SIZE) break
  }
  const complete = stable && read === total
  const ordered = included()
    .reverse()
    .sort((a, b) => a.time - b.time)
  return {
    samples: ordered.slice(-SAMPLE_SIZE),
    complete,
    limited: !complete && ordered.length < SAMPLE_SIZE,
    summary: complete ? summarize(ordered) : null,
  }
}

export function modelHealth(api: Api, roster: ReturnType<typeof activeRoster>) {
  type Result = { end: number; data: Awaited<ReturnType<typeof collect>> }
  const caches = new WeakMap<object, ReturnType<typeof shortCache<Result>>>()
  const starts: number[] = []
  return async (query: Query, visible: Set<string>) => {
    if (!visible.has(query.model)) throw new Failure(403)
    const members = await roster()
    let cache = caches.get(members)
    if (!cache) {
      cache = shortCache<Result>(32)
      caches.set(members, cache)
    }
    const load = async () => {
      // Bound distinct, uncached scans as well as the server's global concurrency.
      const now = Date.now()
      while (starts.length && starts[0] <= now - 10000) starts.shift()
      if (starts.length >= 24) throw new Failure(503)
      starts.push(now)
      return { end: query.end, data: await collect(api, query, members) }
    }
    // Bucket only the cache identity, never the upstream cutoff. A client with
    // an earlier clock cannot receive samples or a summary past its own cutoff.
    const key = JSON.stringify([query.model, query.start, Math.floor(query.end / 30)])
    const snapshot = await cache(key, load)
    if (snapshot.end > query.end) return (await cache(JSON.stringify(query), load)).data
    return snapshot.data
  }
}
