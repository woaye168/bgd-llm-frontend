export const PAGE = 100
export const DAY = 86400
export const HOUR = 3600
export type Step = 300 | 3600 | 86400
export type Period = { start: number; end: number }
export type Selection = { model?: string; tokenId?: number }
export type Dict = Record<string, unknown>
export const num = (n: number) => n.toLocaleString('en-US')
export const short = (n: number) =>
  n >= 99999950
    ? `${(Math.round(n / 1e6) / 100).toFixed(2)}亿`
    : n >= 10000
      ? `${(Math.round(n / 100) / 100).toFixed(2)}万`
      : num(n)
export const rateHint =
  '缓存命中率 = 命中缓存的 Token 总量 ÷ 已上报缓存数据的输入 Token 总量。未上报的请求不计入，暂无数据时显示 —。'
export const align = (time: number, step: Step = DAY) =>
  Math.floor((time + 28800) / step) * step - 28800
export const defaultStep = ({ start, end }: Period): Step =>
  end - start >= DAY * 3 ? DAY : end - start >= HOUR * 2 ? HOUR : 300
export function preset(index: number, now: number): Period {
  const today = align(now)
  const offset = index === 4 ? new Date((today + 28800) * 1000).getUTCDate() - 1 : [0, 1, 6, 29][index]
  return { start: today - DAY * offset, end: index === 1 ? today - 1 : now }
}
export function clipped(window: Period, step: Step, from: number, to: number) {
  const edge = align(window.start, step)
  return {
    start: Math.max(window.start, edge + Math.min(from, to) * step),
    end: Math.min(window.end, edge + (Math.max(from, to) + 1) * step - 1),
  }
}
export function object(value: unknown): Dict {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : {}
}
export function other(value: unknown): Dict {
  try {
    return object(typeof value === 'string' ? JSON.parse(value) : value)
  } catch {
    return {}
  }
}
export const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : '')
function positive(value: unknown) {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null
}
export function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}
export function currency(status: Dict) {
  const type = status.quota_display_type
  const scale = positive(status.quota_per_unit)
  const symbol =
    type === 'USD'
      ? '$'
      : type === 'CNY'
        ? '¥'
        : type === 'CUSTOM'
          ? text(status.custom_currency_symbol)
          : ''
  const exchange =
    type === 'USD'
      ? 1
      : positive(type === 'CNY' ? status.usd_exchange_rate : status.custom_currency_exchange_rate)
  const enabled = scale && exchange && symbol
  const format = (v: number | null, precision = 2) => {
    if (v === null) return '—'
    if (!enabled) return `${num(v)} 额度`
    const value = (v / scale) * exchange
    if (value > 0 && value < 10 ** -precision)
      return `<${symbol}${(10 ** -precision).toFixed(precision)}`
    return symbol + value.toFixed(precision)
  }
  return format
}
export type Money = ReturnType<typeof currency>
export function grade(r: number | null) {
  return r == null || !Number.isFinite(r) || r < 0 || r > 100
    ? -1
    : r >= 90
      ? 4
      : r >= 70
        ? 3
        : r >= 40
          ? 2
          : r > 0
            ? 1
            : 0
}
export function rateLabel(rate: number | null, digits = 2) {
  if (rate === null || grade(rate) < 0) return '—'
  const rounded = Number(rate.toFixed(digits))
  if (rate > 0 && !rounded) return '<' + (10 ** -digits).toFixed(digits) + '%'
  return (
    (grade(rate) !== grade(rounded) || (rounded === 100 && rate < 100) ? '<' : '') +
    rate.toFixed(digits) +
    '%'
  )
}
export function speed(ms: number | null) {
  return ms === null || !Number.isFinite(ms) || ms <= 0
    ? -1
    : ms < 2500
      ? 0
      : ms < 4000
        ? 1
        : ms < 8000
          ? 2
          : ms < 15000
            ? 3
            : 4
}
export function seconds(ms: number) {
  for (const places of [1, 2, 3]) {
    const v = (ms / 1000).toFixed(places)
    if (speed(Math.round(Number(v) * 1000)) === speed(ms)) return v
  }
  return String(ms / 1000)
}
function streamInfo(stream: boolean | null, v: unknown) {
  const s = object(v),
    reason = text(s.end_reason)
  if (stream === true) {
    if (reason === 'client_gone')
      return { tone: 'broken', label: '中断', detail: '客户端断开 · client_gone' }
    if (s.status === 'error')
      return { tone: 'broken', label: '中断', detail: reason ? '流中断 · ' + reason : '流中断' }
    if (s.status === 'ok')
      return { tone: 'goodEnd', label: '成功', detail: reason ? '正常结束 · ' + reason : '正常结束' }
  }
  return { tone: 'muted', label: '未记录', detail: stream === false ? '非流式，不适用' : '未记录' }
}
export function billing(o: Dict, quota: number | null) {
  if (o.billing_source === 'subscription')
    return {
      name: text(o.subscription_plan_title).trim() || '订阅套餐',
      label: '订阅套餐',
      icon: 'model',
    }
  if (o.billing_source === 'wallet') return { name: '账户钱包', label: '账户钱包', icon: 'key' }
  if (quota === 0) return { name: '无额度扣减', label: '无额度扣减', icon: 'check' }
  return { name: '未记录', label: '未记录', icon: 'chart' }
}

// Only fields present in the member response enter the UI/query cache. Never forward raw `other`.
export function parseLog(source: unknown) {
  const log = object(source),
    o = other(log.other)
  const time = count(log.created_at)
  if (!time || time > 253402185599 || log.type !== 2) throw new Error('使用记录格式异常')
  const input = count(log.prompt_tokens),
    output = count(log.completion_tokens),
    quota = count(log.quota)
  const stream = typeof log.is_stream === 'boolean' ? log.is_stream : null
  const cached = count(o.cache_tokens)
  const hits = input && cached !== null && cached <= input ? cached : null
  const chain =
    Array.isArray(o.request_conversion) && o.request_conversion.every((v) => text(v))
      ? o.request_conversion.map((v) => text(v).trim())
      : []
  const raw = text(o.request_path).split(/[?#]/)[0]
  const path = /^\/(?!\/)/.test(raw) ? raw : ''
  const tokenId = count(log.token_id) || undefined
  const sid = positive(o.subscription_id) ?? positive(o.user_subscription_id)
  return {
    time,
    tokenId,
    tokenName: text(log.token_name),
    model: text(log.model_name),
    group: text(log.group),
    requestId: text(log.request_id),
    path,
    chain,
    converted: chain.some((s) => s !== chain[0]),
    tokens: input !== null && output !== null ? input + output : null,
    requests: 1,
    input,
    hits,
    rate: hits !== null && input ? (hits / input) * 100 : null,
    stream,
    state: streamInfo(stream, o.stream_status),
    first: stream ? positive(o.frt) : null,
    duration:
      typeof log.use_time === 'number' && Number.isFinite(log.use_time) && log.use_time >= 0
        ? log.use_time
        : null,
    effort: text(o.reasoning_effort),
    billing: billing(o, quota),
    quota,
    source: text(o.billing_source),
    subscriptionId: sid,
    planId: positive(o.subscription_plan_id),
    subscriptionCharge: count(o.subscription_consumed),
    tier: text(o.matched_tier),
    mode: text(o.billing_mode),
    unit: text(o.billing_unit),
  }
}
export type Log = ReturnType<typeof parseLog>
export type PageResult = { rows: Log[]; total: number }
export function parsePage(value: unknown): PageResult {
  const data = object(value),
    total = count(data.total),
    items = data.items ?? (total === 0 ? [] : null)
  if (total === null || !Array.isArray(items) || items.length > PAGE || items.length > total)
    throw new Error('使用记录分页异常')
  return { rows: items.map(parseLog), total }
}

export function subscriptionUsage(rows: Log[], id: number, from: number, to: number) {
  let amount = 0
  for (const r of rows) {
    if (r.time < from || r.time > to || r.source === 'wallet') continue
    if (r.source !== 'subscription' || !r.subscriptionId) return null
    if (r.subscriptionId !== id) continue
    const charged = r.subscriptionCharge ?? (r.quota === 0 ? 0 : null)
    if (charged === null) return null
    amount += charged
  }
  return amount
}

export type Sample = {
  model: string
  time?: number
  tokenId?: number
  tokenName?: string
  requests: number
  tokens: number | null
  input?: number | null
  hits?: number | null
}
export function summary(value: unknown, flow: boolean): Sample[] {
  if (value === null) return []
  if (!Array.isArray(value)) throw new Error('统计数据格式异常')
  return value.map((raw) => {
    const row = object(raw),
      requests = count(row.count),
      time = count(row.created_at)
    if (requests === null || (!flow && !time)) throw new Error('统计数据缺少必要字段')
    return {
      model: text(row.model_name),
      time: flow ? undefined : time!,
      tokenId: flow ? count(row.token_id) || undefined : undefined,
      tokenName: text(row.token_name),
      requests,
      tokens: count(row.token_used),
    }
  })
}
export const matches = (r: Sample, f: Selection) =>
  (!f.model || r.model === f.model) && (!f.tokenId || r.tokenId === f.tokenId)
export type Metric = { requests: number; tokens: number | null; rate: number | null }
export function aggregate(rows: Sample[]): Metric {
  let tokens: number | null = 0,
    requests = 0,
    input = 0,
    hits = 0
  for (const row of rows) {
    requests += row.requests
    tokens = row.tokens === null || tokens === null ? null : tokens + row.tokens
    if (row.hits != null && row.input) {
      input += row.input
      hits += row.hits
    }
  }
  return { tokens, requests, rate: input > 0 ? (100 * hits) / input : null }
}
export type Ranked = Metric & { name: string; id: string | number }
export function rankRows(rows: Sample[], filter: Selection, kind: 'm' | 'k'): Ranked[] {
  const model = kind === 'm',
    groups = new Map<string | number, Sample[]>()
  const basis = model ? { tokenId: filter.tokenId } : { model: filter.model }
  for (const entry of rows) {
    if (!matches(entry, basis)) continue
    const id = model ? entry.model : (entry.tokenId ?? 0)
    const group = groups.get(id)
    if (group) group.push(entry)
    else groups.set(id, [entry])
  }
  return Array.from(groups, ([id, items]) => ({
    id,
    name: model
      ? String(id) || '未记录'
      : id
        ? items.find((r) => r.tokenName)?.tokenName || `密钥 #${id}`
        : '未关联密钥',
    ...aggregate(items),
  }))
}

// Name is only a query hint. Reject partial rename history or same-name collisions
// unless the stable id and totals reconcile against every model in the flow.
export function reconcile(rows: Log[], flow: Sample[], filter: Selection) {
  if (!filter.tokenId) return undefined
  const actual = rows.filter((r) => matches(r, filter)),
    expected = flow.filter((r) => matches(r, filter))
  if (!expected.length || !actual.length) return undefined
  const a = rankRows(actual, filter, 'm'),
    b = rankRows(expected, filter, 'm')
  if (
    a.length !== b.length ||
    b.some(
      (t) =>
        !a.some(
          (r) =>
            r.id === t.id && r.requests === t.requests && t.tokens !== null && r.tokens === t.tokens,
        ),
    )
  )
    return undefined
  return actual
}
export function orderRows<K extends string, T extends Record<K, number | null>>(
  rows: T[],
  key: K,
  dir: 1 | -1,
) {
  return [...rows].sort((a, b) => {
    const x = a[key],
      y = b[key]
    return x === null ? (y === null ? 0 : 1) : y === null ? -1 : (x - y) * dir
  })
}

// A sparse summary is not evidence of zero activity. Empty bins become zero only for complete detail windows.
export function buckets(rows: Sample[], period: Period, step: Step, complete: boolean) {
  const start = align(period.start, step),
    n = 1 + Math.floor((period.end - start) / step)
  if (n > 9000 || n < 1) return []
  const groups = new Map<number, Sample[]>()
  for (const row of rows) {
    if (!row.time || row.time < period.start || row.time > period.end) continue
    const i = Math.floor((row.time - start) / step)
    const list = groups.get(i)
    if (list) list.push(row)
    else groups.set(i, [row])
  }
  return Array.from({ length: n }, (_, i) => {
    const list = groups.get(i)
    return list || complete ? aggregate(list ?? []) : null
  })
}
export function dayTotals(rows: Sample[], filter: Selection) {
  const days = new Map<number, Sample[]>()
  for (const row of rows) {
    if (!row.time || !matches(row, filter)) continue
    const time = align(row.time),
      group = days.get(time)
    if (group) group.push(row)
    else days.set(time, [row])
  }
  return Array.from(days, ([time, list]) => ({ time, ...aggregate(list) })).flatMap(
    ({ time, tokens, requests }) => (tokens === null ? [] : [{ time, tokens, requests }]),
  )
}
