export interface Pricing {
  data:
    | {
        model_name: string
        description?: string
        vendor_id?: number
        icon?: string
        supported_endpoint_types?: string[] | null
      }[]
    | null
  vendors?: { id: number; name?: string; icon?: string }[] | null
  supported_endpoint?: Record<string, { path?: string; method?: string }>
  model_order?: { recommended?: string[] | null }
}

const standardProtocols = new Map([
  ['openai', 'Chat Completions'],
  ['openai-response', 'Responses'],
  ['anthropic', 'Messages'],
  ['gemini', 'Gemini'],
])
const protocolOrder = [...standardProtocols.keys()]
export interface Protocol {
  type: string
  label: string
  path?: string
}

export function splitCopy(raw?: string) {
  const source = raw?.trim() ?? ''
  const fields: { task?: string; spec?: string; more?: string } = {}
  const plain: string[] = []
  for (const line of source
    .split(/[\r\n|｜]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const match = line.match(/^(用途|场景|特点|规格|说明)\s*[:：]\s*(.*)$/)
    if (!match) plain.push(line)
    else if (match[2]) {
      const key = /用途|场景/.test(match[1]) ? 'task' : match[1] === '说明' ? 'more' : 'spec'
      fields[key] ??= match[2]
    }
  }
  if (!fields.task && !fields.spec && plain.length === 1) {
    const text = plain[0],
      at = text.search(/（默认|\(默认|[，。；]/)
    if (at > 0 && at < text.length - 1)
      plain.splice(0, 1, text.slice(0, at), text.slice(at).replace(/^[，。；]\s*/, ''))
  }
  const task = fields.task || plain.shift() || fields.more || fields.spec || ''
  return { source, task, spec: fields.spec && fields.spec !== task ? fields.spec : plain.join(' · ') }
}

// These families select artwork only. Access, protocol support and order always come from the instance.
const brands = [
  ['deepseek', /deepseek/i, '#397cec'],
  ['kimi', /kimi|moonshot/i, '#0aa38b'],
  ['gpt', /openai|gpt/i, '#7956df'],
  ['minimax', /minimax/i, '#ec8a35'],
  ['claude', /anthropic|claude/i, '#e77d41'],
  ['gemini', /google|gemini/i, '#397cec'],
] as const
function artwork(hints: (string | undefined)[]) {
  for (const hint of hints) {
    const brand = hint && brands.find(([, pattern]) => pattern.test(hint))
    if (brand) return { glyph: brand[0], tone: brand[2] }
  }
  return { glyph: 'model', tone: '#78839f' }
}

export function catalog(pricing: Pricing, allowed: string[] | null) {
  const visible = new Set(allowed ?? [])
  const preferred = new Map((pricing.model_order?.recommended ?? []).map((name, i) => [name, i]))
  const vendors = new Map(pricing.vendors?.map((v) => [v.id, v]))
  const rows = (pricing.data ?? []).filter((row) => row.model_name && visible.delete(row.model_name))
  const position = (name: string) => preferred.get(name) ?? Number.MAX_SAFE_INTEGER
  return rows
    .sort(
      (a, b) =>
        position(a.model_name) - position(b.model_name) || a.model_name.localeCompare(b.model_name),
    )
    .map((row) => {
      const vendor = row.vendor_id === undefined ? undefined : vendors.get(row.vendor_id)
      const protocols: Protocol[] = [...new Set(row.supported_endpoint_types ?? [])]
        .filter(Boolean)
        .map((type) => {
          const path = pricing.supported_endpoint?.[type]?.path
          return {
            type,
            label: standardProtocols.get(type) ?? type,
            path: typeof path === 'string' && /^\/(?!\/)/.test(path) ? path : undefined,
          }
        })
      return {
        name: row.model_name,
        ...artwork([row.icon, vendor?.icon, vendor?.name, row.model_name]),
        ...splitCopy(row.description),
        protocols,
      }
    })
}
export type Model = ReturnType<typeof catalog>[number]

export function protocolList(models: Model[]) {
  const byType = new Map(models.flatMap((model) => model.protocols).map((item) => [item.type, item]))
  const position = (type: string) =>
    protocolOrder.includes(type) ? protocolOrder.indexOf(type) : protocolOrder.length
  return [...byType.values()].sort((a, b) => position(a.type) - position(b.type))
}

export const windows = ['今天', '昨天', '本周', '本月', '指定时间']
export function preset(period: number, now: number) {
  const shanghai = new Date((now + 28800) * 1000)
  const today = Math.floor((now + 28800) / 86400) * 86400 - 28800
  const back = [0, 1, (shanghai.getUTCDay() + 6) % 7, shanghai.getUTCDate() - 1][period] ?? 0
  return { start: today - back * 86400, end: period === 1 ? today - 1 : now }
}
export const batchSize = (width: number) => (width <= 550 ? 3 : width < 1180 ? 4 : 5)

export type Metric = 'requests' | 'tokens'
export type Order = Metric | 'people'
interface Totals {
  requests: number
  tokens: number
}
export interface TeamMember {
  id: number
  name: string
  account: string
  models: (Totals & { model: string })[]
}
export interface Cell extends Totals {
  model: Model
}
export interface Person extends Totals {
  id: number
  name: string
  account: string
  cells: Map<string, Cell>
  favorite: Cell
}
export interface Entry extends Cell {
  people: number
  users: Person[]
}

export function summarize(models: Model[], members: TeamMember[]) {
  const entries = new Map<string, Entry>(
    models.map((model) => [model.name, { model, requests: 0, tokens: 0, people: 0, users: [] }]),
  )
  const persons = new Map<number, Person>()
  for (const user of members) {
    for (const row of user.models ?? []) {
      const entry = entries.get(row.model)
      if (!entry || !(row.requests > 0)) continue
      let person = persons.get(user.id)
      const cell = person?.cells.get(row.model) ?? { model: entry.model, requests: 0, tokens: 0 }
      if (!person) {
        person = {
          id: user.id,
          name: user.name,
          account: user.account,
          cells: new Map(),
          favorite: cell,
          requests: 0,
          tokens: 0,
        }
        persons.set(user.id, person)
      }
      if (!person.cells.has(row.model)) {
        person.cells.set(row.model, cell)
        entry.users.push(person)
        entry.people++
      }
      for (const total of [person, cell, entry]) {
        total.requests += row.requests
        total.tokens += row.tokens
      }
      if (
        cell.requests > person.favorite.requests ||
        (cell.requests === person.favorite.requests && cell.tokens > person.favorite.tokens)
      )
        person.favorite = cell
    }
  }
  return { entries, persons }
}
export type Summary = ReturnType<typeof summarize>
export function memberRows(summary: Summary, focus: string, metric: Metric) {
  const users = focus ? (summary.entries.get(focus)?.users ?? []) : [...summary.persons.values()]
  return users
    .map((person) => ({ person, usage: focus ? person.cells.get(focus)! : person }))
    .sort(
      (a, b) =>
        b.usage[metric] - a.usage[metric] ||
        b.usage.requests - a.usage.requests ||
        a.person.id - b.person.id,
    )
}
export function share(part: number, total: number) {
  return total > 0 ? `${((part * 100) / total).toFixed(1)}%` : '—'
}
export const num = (value: number) => Math.round(value).toLocaleString('en-US')
export const short = (value: number) =>
  value >= 99_999_950
    ? `${(Math.round(value / 1e6) / 100).toFixed(2)}亿`
    : value >= 1e4
      ? `${(Math.round(value / 100) / 100).toFixed(2)}万`
      : num(value)

type PerformancePoint = { success_rate?: number; avg_ttft_ms?: number; avg_tps?: number }
export interface Performance {
  summary?: PerformancePoint | null
  groups?: PerformancePoint[] | null
  window_start?: number
  window_end?: number
  series?: (PerformancePoint & { ts: number })[] | null
}
const validRate = (rate?: number): rate is number =>
  typeof rate === 'number' && rate >= 0 && rate <= 100
const positive = (v?: number): v is number => typeof v === 'number' && v > 0 && Number.isFinite(v)
export const healthLabels = ['正常', '响应较慢', '异常', '暂无数据']
// Presentation thresholds, not an SLA. Compare only observations, never impute missing hours.
function grade(point: PerformancePoint) {
  if (!validRate(point.success_rate)) return 3
  if (point.success_rate < 95) return 2
  return positive(point.avg_ttft_ms) && point.avg_ttft_ms >= 2500 ? 1 : 0
}
export function health(data: Performance | undefined, now: number) {
  const end = Math.min(data?.window_end || now, now)
  const start = Math.floor(now / 3600) * 3600 - 23 * 3600
  const buckets = Array.from({ length: 24 }, (_, i) => ({ time: start + i * 3600, state: 3 }))
  for (const point of data?.series ?? []) {
    if (point.ts > end || point.ts < (data?.window_start ?? start)) continue
    const slot = buckets[Math.floor((point.ts - start) / 3600)]
    const state = grade(point)
    if (slot && state !== 3) slot.state = slot.state === 3 ? state : Math.max(slot.state, state)
  }
  const summary = data?.summary
  const first = data?.groups?.map((group) => group.avg_ttft_ms).filter(positive) ?? []
  const ttft = summary?.avg_ttft_ms ?? (first.length === 1 ? first[0] : undefined)
  return {
    buckets,
    current: buckets[22].state,
    rate: validRate(summary?.success_rate) ? `${summary.success_rate.toFixed(2)}%` : '—',
    speed: positive(summary?.avg_tps) ? `${+summary.avg_tps.toFixed(1)} t/s` : '—',
    first: summary && positive(ttft) ? `${(ttft / 1000).toFixed(2)} s` : '—',
  }
}
