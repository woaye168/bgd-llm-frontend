import { describe, expect, it } from 'vitest'
import {
  arrowDestination,
  bounds,
  calendar,
  choose,
  dateLabel,
  firstDay,
  formatUsage,
  initialSelection,
  outline,
  summarize,
} from './model'

const day = 86400
const today = Date.parse('2026-01-01T00:00:00+08:00') / 1000
const now = today + 3667
const initial = initialSelection(today, now)

describe('上海日期与闭区间', () => {
  it('跨 UTC 日界按上海自然日排列，包含今天共 365 天', () => {
    const { cells, weeks } = calendar([], today, 'requests')
    expect(cells).toHaveLength(365)
    expect(dateLabel(firstDay(now))).toBe('2025-01-02')
    expect(cells[364]).toMatchObject({ time: today, row: 5, col: weeks + 1 })
    expect(cells[0]).toMatchObject({ time: firstDay(now), row: 5, col: 2 })
    expect(new Set(cells.map((c) => `${c.row}/${c.col}`)).size).toBe(365)
  })

  it('包含闰日但不扩展到 366 天', () => {
    const leap = Date.parse('2024-03-01T00:00:00+08:00') / 1000
    expect(dateLabel(calendar([], leap, 'tokens').cells[363].time)).toBe('2024-02-29')
    expect(dateLabel(firstDay(leap))).toBe('2023-03-03')
  })

  it('当天终点截止到当前秒，手填结束分钟包括第 59 秒', () => {
    expect(initial).toMatchObject({ d1: '2026-01-01', clockFrom: '00:00', clockTo: '01:01' })
    expect(bounds(initial, now, true)).toMatchObject({ start: today, end: now, error: '' })
    const f = { ...initial, clockFrom: '00:10', clockTo: '00:10' }
    expect(bounds(f, now, true)).toMatchObject({ start: today + 600, end: today + 659 })
    expect(bounds(f, now, false)).toMatchObject({ start: today, end: now })
  })

  it('空值、不存在的日期、越界、反向与未来起点不可提交', () => {
    for (const patch of [
      { d1: '' },
      { d1: '2025-02-29' },
      { d1: '2025-01-01' },
      { d2: '2026-01-02' },
      { d2: '2025-12-31' },
      { clockFrom: '01:02' },
      { clockFrom: '24:00' },
      { clockTo: '' },
      { clockFrom: '00:30', clockTo: '00:29' },
    ])
      expect(bounds({ ...initial, ...patch }, now, true).error).toBeTruthy()
    expect(bounds({ ...initial, d1: '2025-01-02' }, now, false).error).toBe('')
  })
})

describe('热力日历选取', () => {
  it('允许反选、同日、预览不修改锚点、确认后可以重选', () => {
    const anchor = choose(initial, today, now)
    const preview = choose(anchor, today - 27 * day, now)
    expect(preview).toMatchObject({ d1: '2025-12-05', d2: '2026-01-01', phase: 'done' })
    expect(anchor).toMatchObject({ d1: '2026-01-01', phase: 'picking' })
    expect(choose(anchor, today, now).phase).toBe('done')
    const single = choose(preview, today - day, now)
    expect(single).toMatchObject({ phase: 'picking', clockFrom: '00:00', clockTo: '23:59' })
    expect(bounds(single, now, true)).toMatchObject({ start: today - day, end: today - 1 })
  })

  it('上下逐日、左右逐周，不越过年历边界', () => {
    expect(arrowDestination('ArrowUp', 7)).toBe(6)
    expect(arrowDestination('ArrowDown', 7)).toBe(8)
    expect(arrowDestination('ArrowLeft', 8)).toBe(1)
    expect(arrowDestination('ArrowRight', 8)).toBe(15)
    expect(arrowDestination('ArrowLeft', 3)).toBe(0)
    expect(arrowDestination('ArrowRight', 362)).toBe(364)
    expect(arrowDestination('Enter', 1)).toBeUndefined()
  })

  it('无覆盖不是零请求，部分覆盖不能冒充区间总量', () => {
    const { cells } = calendar(
      [
        { time: today - 2 * day, requests: 0, tokens: 0 },
        { time: today - day, requests: NaN, tokens: NaN },
        { time: today + 120, requests: 9, tokens: 20000 },
      ],
      today,
      'requests',
    )
    expect(cells[362].level).toBe(0)
    expect(cells[363].level).toBe('unknown')
    expect(cells[364].level).toBe(1)
    expect(summarize(cells, today - day, today - day)).toBe('暂无数据覆盖')
    expect(summarize(cells, today - 2 * day, today)).toBe('已覆盖 2/3 天 · 9 次请求 · 2.00万 Token')
    expect(summarize(cells, today - 2 * day, today - 2 * day)).toBe('0 次请求 · 0 Token')
    expect(formatUsage({ requests: 1234, tokens: 123456789 })).toBe('1,234 次请求 · 1.23亿 Token')
  })

  it('指标切换使用各自非零分位数，过滤无关窗口', () => {
    const days = Array.from({ length: 8 }, (_, i) => ({
      time: today - i * day,
      requests: i + 1,
      tokens: 8 - i,
    }))
    days.push({ time: today - 365 * day, requests: 999, tokens: 999 })
    expect(calendar(days, today, 'requests').cells[364].level).toBe(1)
    expect(calendar(days, today, 'tokens').cells[364].level).toBe(4)
  })

  it('合并相邻行的公共边，不跨越周日与下周一的空白', () => {
    const first = { x1: 0, x2: 10, y1: 0, y2: 10 }
    const next = { x1: 0, x2: 10, y1: 10, y2: 20 }
    const joined = outline(
      new Map([
        [2, first],
        [3, next],
      ]),
    )
    expect(joined.match(/H/g)).toHaveLength(2)
    const wraps = outline(
      new Map([
        [8, first],
        [2, next],
      ]),
    )
    expect(wraps.match(/H/g)).toHaveLength(4)
    const stepped = outline(
      new Map([
        [2, first],
        [3, { ...next, x2: 20 }],
      ]),
    )
    expect(stepped).toContain('M10 10H20')
  })
})
