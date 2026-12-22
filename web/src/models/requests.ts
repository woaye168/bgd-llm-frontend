import { DAY, dateTime, dayStart } from '../shared'

export const resultLabels = {
  success: '请求成功',
  failure: '请求失败',
  interrupted: '异常中断',
  unknown: '结果不明',
}

export interface RequestSample {
  time: number
  state: keyof typeof resultLabels
  firstMs?: number
  tps?: number
  durationSec?: number
  reason?: string
}

export interface RequestHealth {
  samples: RequestSample[]
  complete: boolean
  limited: boolean
  summary: { successRate: number | null; firstMs: number | null; tps: number | null } | null
}

export function healthPath(name: string, start: number, end: number) {
  return `/bgd-api/model-health?model=${encodeURIComponent(name)}&start=${dayStart(start)}&end=${dayStart(end) + DAY - 1}`
}

// The official API includes the current, possibly partial hour in its rolling window.
export function liveHours(start: number, end: number, now: number) {
  const hours = Math.floor((now - dayStart(start)) / 3600) + 1
  return dayStart(end) === dayStart(now) && hours >= 1 && hours <= 720 ? hours : null
}

const positive = (n: number | null | undefined): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0
const first = (ms?: number | null) => (positive(ms) ? `${(ms / 1000).toFixed(2)} s` : '—')
const speed = (tps?: number | null) => (positive(tps) ? `${tps.toFixed(1)} t/s` : '—')
const validRate = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 100

export interface LiveMetrics {
  window_start: number
  window_end: number
  summary?: { success_rate?: number; avg_ttft_ms?: number; avg_tps?: number } | null
  groups?: { avg_ttft_ms?: number }[] | null
}

export function liveStats(data: LiveMetrics | undefined, start: number, now: number) {
  // The app's server-adjusted clock ticks once a minute. Reject stale or shifted windows.
  if (
    !data ||
    data.window_start !== dayStart(start) ||
    !Number.isSafeInteger(data.window_end) ||
    Math.abs(data.window_end - now) > 60 ||
    Math.floor(data.window_end / 3600) !== Math.floor(now / 3600) ||
    !validRate(data.summary?.success_rate)
  )
    return null
  const groups = Array.isArray(data.groups)
    ? data.groups.map((g) => g?.avg_ttft_ms).filter(positive)
    : []
  // Group means cannot be combined without their sample weights.
  return {
    scope: 'period',
    rate: `${data.summary.success_rate.toFixed(2)}%`,
    first: first(data.summary.avg_ttft_ms ?? (groups.length === 1 ? groups[0] : null)),
    speed: speed(data.summary.avg_tps),
  }
}

export function requestDetails(sample: RequestSample) {
  const details = [['请求时间', dateTime(sample.time)]]
  if (sample.state !== 'failure' || positive(sample.firstMs) || positive(sample.tps))
    details.push(['首字延迟', first(sample.firstMs)], ['输出速度', speed(sample.tps)])
  if (typeof sample.reason === 'string' && sample.reason) details.push(['原因', sample.reason])
  const seconds = sample.durationSec
  details.push(['总耗时', positive(seconds) || seconds === 0 ? `${seconds.toFixed(2)} s` : '—'])
  return details
}

function average(values: (number | undefined)[]) {
  const measured = values.filter(positive)
  return measured.length ? measured.reduce((sum, n) => sum + n, 0) / measured.length : null
}

export function requestView(data: RequestHealth) {
  if (
    !Array.isArray(data?.samples) ||
    data.samples.some(
      (s) =>
        !s ||
        !Number.isSafeInteger(s.time) ||
        s.time < 0 ||
        s.time > 253402300799 ||
        !Object.hasOwn(resultLabels, s.state),
    )
  )
    throw new Error('请求数据暂不可用')

  // Preserve the server's order even for requests recorded in the same second.
  const samples = data.samples.slice(-50)
  const n = samples.length
  const successes = samples.filter((s) => s.state === 'success')
  // Client cancellations and business rejections were removed upstream. An interrupted
  // sample is a confirmed server-side stream error, not an indeterminate outcome.
  const known = samples.filter((s) => s.state !== 'unknown').length
  const recentRate = known ? (successes.length * 100) / known : null
  const consecutive = samples.at(-1)?.state === 'failure' && samples.at(-2)?.state === 'failure'
  const state = consecutive
    ? 'critical'
    : recentRate === null
      ? 'unknown'
      : recentRate < 90
        ? 'warning'
        : 'normal'

  // Never fill gaps in a period summary with measurements from a different population.
  const period = data.complete && !data.limited ? data.summary : null
  const scope = !n ? 'none' : period ? 'period' : 'recent'
  const stats = period ?? {
    successRate: recentRate,
    firstMs: average(successes.map((s) => s.firstMs)),
    tps: average(successes.map((s) => s.tps)),
  }
  const rate = stats.successRate
  return {
    samples,
    state,
    scope,
    count: n ? `${data.complete && !data.limited && n < 50 ? '共' : '最近'} ${n} 次请求` : '',
    empty: data.limited || !data.complete ? '请求数据受限' : '此时段没有请求',
    rate: n && validRate(rate) ? `${rate.toFixed(2)}%` : '—',
    first: n ? first(stats.firstMs) : '—',
    speed: n ? speed(stats.tps) : '—',
  } as const
}

// The unused part of a short bar is not a request. Gaps between ticks are hit targets.
export function requestAt(x: number, left: number, right: number, count: number) {
  if (x < left || x > right || right <= left || !count) return null
  return Math.min(count - 1, Math.floor(((x - left) * count) / (right - left)))
}
