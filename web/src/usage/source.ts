import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../shared'
import {
  aggregate,
  align,
  buckets,
  DAY,
  dayTotals,
  HOUR,
  matches,
  orderRows,
  PAGE,
  parsePage,
  rankRows,
  reconcile,
  summary,
  type Log,
  type Period,
  type Sample,
  type Selection,
  type Step,
} from './domain'
import type { Ordering } from './ui'

export type LogOrder = Ordering<'time' | 'tokens' | 'rate' | 'quota' | 'first' | 'duration'>
const queryPeriod = ({ start, end }: Period) => `start_timestamp=${start}&end_timestamp=${end}`
async function readPage(
  period: Period,
  page: number,
  signal: AbortSignal,
  model?: string,
  token?: string,
) {
  const filter =
    (model ? '&model_name=' + encodeURIComponent(model) : '') +
    (token ? '&token_name=' + encodeURIComponent(token) : '')
  const data = parsePage(
    await api<unknown>(
      `/api/log/self?type=2&p=${page + 1}&page_size=${PAGE}&${queryPeriod(period)}${filter}`,
      { signal },
    ),
  )
  if (
    data.rows.some((r) => r.time < period.start || r.time > period.end || (model && r.model !== model))
  )
    throw new Error('接口返回了筛选范围外的记录')
  return data
}
// Only a bounded, fully read, stable window may substitute for an aggregate.
// Member-facing ids are per-page display numbers, never a synchronization cursor.
export async function readWindow(period: Period, signal: AbortSignal, model?: string, token?: string) {
  const first = await readPage(period, 0, signal, model, token)
  if (first.total === first.rows.length) return { ...first, complete: true }
  if (first.total > 5 * PAGE || period.end - period.start >= 7 * DAY || first.rows.length !== PAGE)
    return { ...first, complete: false }
  const all = [...first.rows]
  for (let i = 1; i < Math.ceil(first.total / PAGE); i++) {
    signal.throwIfAborted()
    const next = await readPage(period, i, signal, model, token)
    if (next.total !== first.total || next.rows.length !== Math.min(PAGE, first.total - i * PAGE))
      return { ...first, complete: false }
    all.push(...next.rows)
  }
  if (new Set(all.map((r) => r.requestId).filter(Boolean)).size < all.filter((r) => r.requestId).length)
    return { ...first, complete: false }
  return { rows: all, total: first.total, complete: true }
}
async function readSummary(period: Period, flow: boolean, signal: AbortSignal) {
  const path = flow ? '/api/data/flow/self' : '/api/data/self'
  return summary(await api<unknown>(`${path}?${queryPeriod(period)}`, { signal }), flow)
}
export function windowQuery(user: number, period: Period, model?: string) {
  return {
    queryKey: ['usage', 'detail', user, period.start, period.end, model],
    queryFn: ({ signal }: { signal: AbortSignal }) => readWindow(period, signal, model),
    gcTime: 60_000,
  }
}
export function useOverview(
  user: number,
  period: Period,
  selection: Selection,
  step: Step,
  page: number,
  order: LogOrder,
  now: number,
) {
  const { model, tokenId } = selection
  const base = useQuery(windowQuery(user, period))
  const all = base.data?.complete ? base.data.rows : undefined
  const fallback = !all && !base.isPending
  const filtered = useQuery({ ...windowQuery(user, period, model), enabled: fallback && !!model })
  const focused = all ?? (model && filtered.data?.complete ? filtered.data.rows : undefined)
  const active = all || !model ? base : filtered
  const aligned = period.start % HOUR === 0 && (period.end >= now - 60 || (period.end + 1) % HOUR === 0)
  const useSummary = fallback && aligned
  const flow = useQuery({
    queryKey: ['usage', 'flow', user, period.start, period.end],
    queryFn: ({ signal }) => readSummary(period, true, signal),
    enabled: useSummary,
  })
  const target =
    useSummary && tokenId && !focused ? flow.data?.filter((row) => matches(row, selection)) : undefined
  const name = target?.find((row) => row.tokenName)?.tokenName
  const byName =
    !!name && !!target && aggregate(target).requests <= PAGE * 5 && (!model || !filtered.isPending)
  const narrow = useQuery({
    queryKey: ['usage', 'token', user, period.start, period.end, tokenId, model, name],
    queryFn: ({ signal }) => readWindow(period, signal, model, name),
    enabled: byName,
    gcTime: 60_000,
  })
  const hourly = useQuery({
    queryKey: ['usage', 'hours', user, period.start, period.end],
    queryFn: ({ signal }) => readSummary(period, false, signal),
    enabled: useSummary && !tokenId && !focused,
  })
  const extra = useQuery({
    queryKey: ['usage', 'page', user, period.start, period.end, model, page],
    queryFn: ({ signal }) => readPage(period, page, signal, model),
    enabled: !!active.data && !focused && !tokenId && page > 0,
    gcTime: 30_000,
  })
  const stats = useMemo(() => {
    const ranks = all ?? (useSummary ? flow.data : undefined)
    const models = ranks && rankRows(ranks, { tokenId }, 'm')
    const keys = (focused ?? ranks) && rankRows((focused ?? ranks)!, { model }, 'k')
    const selected =
      focused?.filter((r) => matches(r, { tokenId, model })) ??
      (byName && narrow.data?.complete && ranks
        ? reconcile(narrow.data.rows, ranks, { tokenId, model })
        : undefined)
    const hourData =
      useSummary && !tokenId ? hourly.data?.filter((r) => matches(r, { model })) : undefined
    const totalRows = selected ?? hourData ?? ranks?.filter((r) => matches(r, { tokenId, model }))
    const totals = totalRows && (selected || totalRows.length) ? aggregate(totalRows) : null
    const points: Sample[] | undefined = selected ?? (step !== 300 ? hourData : undefined)
    const bins = points ? buckets(points, period, step, !!selected) : []
    return { selected, models, keys, totals, bins }
  }, [
    focused,
    model,
    tokenId,
    period,
    step,
    flow.data,
    hourly.data,
    all,
    useSummary,
    byName,
    narrow.data,
  ])
  const sorted = useMemo(
    () => stats.selected && orderRows(stats.selected, order.field, order.dir),
    [stats.selected, order],
  )
  const total = sorted ? sorted.length : tokenId ? null : (active.data?.total ?? null)
  const offset = Math.min(page, Math.max(0, Math.ceil((total ?? 0) / PAGE) - 1)) * PAGE
  const current = page === 0 ? active : extra
  const records = useMemo(
    () => (sorted ? sorted.slice(offset, offset + PAGE) : tokenId ? undefined : current.data?.rows),
    [sorted, offset, tokenId, current.data],
  )
  const loading =
    base.isPending ||
    (!!model && fallback && filtered.isPending) ||
    (!!tokenId && useSummary && !focused && flow.isPending) ||
    (byName && narrow.isPending)
  const logError = loading
    ? ''
    : active.isError || (!sorted && !tokenId && current.isError) || (byName && narrow.isError)
      ? '使用记录加载失败'
      : !sorted && tokenId
        ? '此范围无法按密钥 ID 精确筛选，请缩短时间范围。'
        : ''
  const notice = loading
    ? ''
    : !stats.selected
      ? !aligned
        ? '起止时间未对齐整小时，缺少完整明细，请缩短范围。'
        : tokenId
          ? '当前仅有密钥区间汇总，请缩短范围查看趋势。'
          : step === 300
            ? '缺少完整明细，请缩短时间范围查看 5 分钟趋势。'
            : '仅显示已入库的小时汇总，缓存命中率需完整明细。'
      : step === 300 && !stats.bins.length
        ? '请选择较短时段查看 5 分钟趋势。'
        : ''
  const waiting = loading || !!(useSummary && !focused && (tokenId ? flow.isPending : hourly.isPending))
  return {
    ...stats,
    records,
    total,
    loading: waiting,
    logLoading: loading || !!(!sorted && !tokenId && page && extra.isPending),
    logError,
    notice,
    rankError: useSummary && flow.isError,
    chartError: useSummary && !focused && !tokenId && hourly.isError,
    retry: () => {
      void base.refetch()
      if (fallback && model) void filtered.refetch()
      if (useSummary) {
        void flow.refetch()
        if (!tokenId && !focused) void hourly.refetch()
      }
      if (page && !sorted && !tokenId) void extra.refetch()
      if (byName) void narrow.refetch()
    },
  }
}

// A heatmap may include covered zeroes from a complete detail interval only.
export function useCalendar(
  user: number,
  selection: Selection,
  now: number,
  opened: boolean,
  period: Period,
  rows: Log[] | undefined,
  maxDays: number,
) {
  const { tokenId, model } = selection
  const range = { start: align(now) - (Math.min(365, maxDays) - 1) * DAY, end: now }
  const key = ['usage', 'calendar', user, range.start, align(now)]
  const history = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => readSummary(range, false, signal),
    enabled: opened && !tokenId,
    staleTime: 60_000,
  })
  return useMemo(() => {
    const days = dayTotals(!tokenId ? (history.data ?? []) : [], { model })
    if (rows && period.end - period.start < 7 * DAY) {
      const exact = dayTotals(rows, { tokenId, model })
      for (let day = align(period.start); day <= period.end; day += DAY) {
        if (day < period.start || Math.min(day + DAY - 1, now) > period.end) continue
        const i = days.findIndex((r) => r.time === day)
        const found = exact.find((r) => r.time === day)
        if (!found && rows.some((r) => align(r.time) === day)) continue
        const entry = found ?? { time: day, requests: 0, tokens: 0 }
        if (i >= 0) days[i] = entry
        else days.push(entry)
      }
    }
    return {
      days,
      loading: !tokenId && history.isPending,
      error: !tokenId && history.isError ? '历史统计加载失败' : undefined,
    }
  }, [history.data, history.isPending, history.isError, period, rows, tokenId, model, now])
}
