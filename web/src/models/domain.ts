import { modelIcon, modelTone } from './brands'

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

// A display-only restriction may narrow, never extend, the advertised protocols.
function memberProtocols(description: string, advertised: string[]) {
  const onlyResponses =
    /^(?:接入[：:]\s*仅使用\s*responses|只支持[「『]responses[」』]接口调用)\s*(?:[。|｜]|$)/im.test(
      description,
    )
  return onlyResponses && advertised.includes('openai-response') ? ['openai-response'] : advertised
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
      const source = row.description?.trim() ?? ''
      const protocols: Protocol[] = [
        ...new Set(memberProtocols(source, row.supported_endpoint_types ?? [])),
      ]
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
        source,
        vendor: vendor?.name?.trim(),
        icon: modelIcon(row.icon, vendor?.icon),
        tone: modelTone(row.model_name, vendor?.name, row.icon, vendor?.icon),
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
