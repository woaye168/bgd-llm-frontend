import { DAY, dateTime, dayStart } from '../shared'

export interface UsageDay {
  time: number
  requests: number
  tokens: number
}

export type Metric = 'requests' | 'tokens'
export interface Selection {
  phase: 'initial' | 'picking' | 'done'
  d1: string
  d2: string
  clockFrom: string
  clockTo: string
}

export const dateLabel = (t: number) => dateTime(t).slice(0, 10)
const clock = (t: number) => dateTime(t).slice(11, 16)
export const firstDay = (now: number) => dayStart(now) - 364 * DAY

export function initialSelection(start: number, end: number): Selection {
  return {
    phase: 'initial',
    d1: dateLabel(start),
    d2: dateLabel(end),
    clockFrom: clock(start),
    clockTo: clock(end),
  }
}

function parseDate(date: string) {
  const t = Date.parse(`${date}T00:00:00+08:00`) / 1000
  return Number.isFinite(t) && dateLabel(t) === date ? t : NaN
}

function parseMinute(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN
  const [h, m] = value.split(':').map(Number)
  return h * 3600 + m * 60
}

export function bounds(fields: Selection, now: number, minutes: boolean) {
  const a = parseDate(fields.d1)
  const b = parseDate(fields.d2)
  const start = a + (minutes ? parseMinute(fields.clockFrom) : 0)
  // Endpoints are inclusive Unix seconds, including the last second in a typed minute.
  const end = Math.min(now, b + (minutes ? parseMinute(fields.clockTo) + 59 : DAY - 1))
  let error = ''
  if (!(firstDay(now) <= a && a <= b && b <= dayStart(now))) {
    error = '请在近一年内选择有效的起止日期'
  } else if (!(start <= end)) {
    error = '请检查起止时间，开始时间不能晚于结束时间或当前时间'
  }
  return { a, b, start, end, error }
}

// Pointer and keyboard previews use this same calculation but never modify the anchor.
export function choose(selection: Selection, day: number, now: number): Selection {
  const picking = selection.phase === 'picking'
  const anchor = picking ? parseDate(selection.d1) : day
  const a = Math.min(day, anchor)
  const b = Math.max(day, anchor)
  return {
    phase: picking ? 'done' : 'picking',
    d1: dateLabel(a),
    d2: dateLabel(b),
    clockFrom: '00:00',
    clockTo: b === dayStart(now) ? clock(now) : '23:59',
  }
}

export function arrowDestination(key: string, index: number) {
  const move = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[key]
  return typeof move === 'number' ? Math.min(364, Math.max(0, index + move)) : undefined
}

export function formatUsage({ requests, tokens }: Pick<UsageDay, 'requests' | 'tokens'>) {
  const number = (n: number) => Math.round(n).toLocaleString('en-US')
  const amount =
    tokens >= 99999950
      ? (Math.round(tokens / 1e6) / 100).toFixed(2) + '亿'
      : tokens >= 10000
        ? (Math.round(tokens / 100) / 100).toFixed(2) + '万'
        : number(tokens)
  return `${number(requests)} 次请求 · ${amount} Token`
}

export function calendar(days: UsageDay[], today: number, metric: Metric) {
  const first = firstDay(today)
  const offset = (new Date((first + 28800) * 1000).getUTCDay() + 6) % 7
  const monday = first - offset * DAY
  const weeks = Math.ceil((365 + offset) / 7)
  const months = Array.from({ length: weeks }, (_, i) => {
    const date = dateLabel(monday + i * 7 * DAY)
    return i < weeks - 1 && Number(date.slice(8)) <= 7 ? `${Number(date.slice(5, 7))}月` : ''
  })
  const byDay = new Map<number, UsageDay>()
  for (const item of days) {
    const time = dayStart(item.time)
    if (
      time >= first &&
      time <= today &&
      Number.isFinite(item.requests) &&
      item.requests >= 0 &&
      Number.isFinite(item.tokens) &&
      item.tokens >= 0
    )
      byDay.set(time, item)
  }
  const positive = Array.from(byDay.values(), (day) => day[metric])
    .filter(Boolean)
    .sort((a, b) => a - b)
  const limits = [0.25, 0.5, 0.75].map((p) => positive[Math.floor(positive.length * p)])
  const cells = Array.from({ length: 365 }, (_, index) => {
    const time = first + index * DAY
    const stats = byDay.get(time)
    const value = stats?.[metric]
    const level =
      value === undefined ? 'unknown' : value === 0 ? 0 : 1 + limits.filter((v) => v < value).length
    const label = dateLabel(time) + '　' + (stats ? formatUsage(stats) : '暂无数据覆盖')
    const row = ((offset + index) % 7) + 2
    const col = Math.floor((offset + index) / 7) + 2
    return { time, stats, label, level, row, col }
  })
  return { cells, weeks, months }
}

export function summarize(cells: ReturnType<typeof calendar>['cells'], start: number, end: number) {
  let count = 0,
    requests = 0,
    tokens = 0
  for (const { time, stats } of cells) {
    if (!stats || time < start || time > end) continue
    count++
    requests += stats.requests
    tokens += stats.tokens
  }
  if (!count) return '暂无数据覆盖'
  const total = (end - start) / DAY + 1
  return (count < total ? `已覆盖 ${count}/${total} 天 · ` : '') + formatUsage({ requests, tokens })
}

type Rect = { x1: number; x2: number; y1: number; y2: number }

// Each weekday contributes at most one horizontal run. Remove shared borders only
// for overlapping runs; a short Sunday → Monday selection needs two outlines.
export function outline(rows: Map<number, Rect>) {
  let path = ''
  function horizontal(row: Rect, next: Rect | undefined, y: number) {
    if (!next || next.x1 >= row.x2 || next.x2 <= row.x1) {
      path += `M${row.x1} ${y}H${row.x2}`
      return
    }
    if (row.x1 < next.x1) path += `M${row.x1} ${y}H${next.x1}`
    if (row.x2 > next.x2) path += `M${next.x2} ${y}H${row.x2}`
  }
  for (const [i, row] of rows) {
    const above = rows.get(i - 1),
      below = rows.get(i + 1)
    const top = above ? Math.round((above.y2 + row.y1) / 2) : row.y1
    const bottom = below ? Math.round((below.y1 + row.y2) / 2) : row.y2
    path += `M${row.x1} ${top}V${bottom}M${row.x2} ${top}V${bottom}`
    horizontal(row, above, top)
    horizontal(row, below, bottom)
  }
  return path
}
