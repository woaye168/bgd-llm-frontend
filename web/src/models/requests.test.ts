import { describe, expect, it } from 'vitest'
import {
  healthPath,
  liveHours,
  liveStats,
  requestAt,
  requestDetails,
  requestView,
  type RequestHealth,
  type RequestSample,
} from './requests'

const start = Date.parse('2026-02-26T00:00:00+08:00') / 1000
const now = start + 3600 * 4 + 123
const success: RequestSample = { time: now, state: 'success', firstMs: 1500, tps: 15 }
const failure: RequestSample = { time: now, state: 'failure' }
const unknown: RequestSample = { time: now, state: 'unknown' }
const interrupted: RequestSample = { time: now, state: 'interrupted' }
const recent = (samples: RequestSample[]): RequestHealth => ({
  samples,
  complete: false,
  limited: true,
  summary: null,
})

describe('request windows', () => {
  it('sends inclusive Shanghai calendar days, not a rolling 24-hour range', () => {
    expect(healthPath('a+b / 测试', now, now + 86400)).toBe(
      `/bgd-api/model-health?model=a%2Bb%20%2F%20%E6%B5%8B%E8%AF%95&start=${start}&end=${start + 172799}`,
    )
    expect(healthPath('a', start, now)).toBe(healthPath('a', now, start + 86399))
  })
  it('requests live metrics only through today and includes the partial hour up to 720 hours', () => {
    expect(liveHours(start, start, start)).toBe(1)
    expect(liveHours(start, now, now)).toBe(5)
    expect(liveHours(start, start + 86399, start + 86399)).toBe(24)
    expect(liveHours(start, start + 86399, start + 86400)).toBeNull()
    const end = start + 720 * 3600 - 1
    expect(liveHours(start, end, end)).toBe(720)
    expect(liveHours(start, end + 1, end + 1)).toBeNull()
  })
  it('rejects stale, missing, and mismatched windows, never averages group averages', () => {
    const data = {
      window_start: start,
      window_end: now,
      summary: { success_rate: 99, avg_tps: 24.8 },
      groups: [{ avg_ttft_ms: 0 }, { avg_ttft_ms: 850 }],
    }
    expect(liveStats(data, start, now)).toEqual({
      scope: 'period',
      rate: '99.00%',
      first: '0.85 s',
      speed: '24.8 t/s',
    })
    expect(liveStats({ ...data, window_start: start - 3600 }, start, now)).toBeNull()
    expect(liveStats({ ...data, window_end: now - 61 }, start, now)).toBeNull()
    expect(liveStats({ ...data, window_end: now + 61 }, start, now)).toBeNull()
    expect(liveStats({ ...data, window_end: start + 3599 }, start, start + 3600)).toBeNull()
    expect(liveStats({ ...data, summary: null }, start, now)).toBeNull()
    expect(
      liveStats({ ...data, groups: [{ avg_ttft_ms: 400 }, { avg_ttft_ms: 800 }] }, start, now)?.first,
    ).toBe('—')
  })
})

describe('single request health', () => {
  it('uses the newest 50 without padding, reordering ties, or collapsing repeated timestamps', () => {
    const samples = [failure, ...Array(48).fill(success), interrupted, unknown]
    const view = requestView(recent(samples))
    expect(view.samples).toEqual(samples.slice(1))
    expect(view.count).toBe('最近 50 次请求')
    expect(view.rate).toBe('97.96%')
    expect(requestView({ ...recent([success]), complete: true, limited: false })).toMatchObject({
      count: '共 1 次请求',
      samples: [success],
      scope: 'recent',
    })
  })
  it('prioritizes two actual consecutive failures, even above the 90% threshold', () => {
    const view = (samples: RequestSample[]) => requestView(recent(samples)).state
    expect(view([...Array(48).fill(success), failure, failure])).toBe('critical')
    expect(view([failure])).toBe('warning')
    expect(view([failure, unknown, failure])).toBe('warning')
    expect(view([failure, interrupted, failure])).toBe('warning')
    expect(view([failure, failure, success])).toBe('warning')
    expect(view([failure, ...Array(9).fill(success)])).toBe('normal')
    expect(view([failure, ...Array(8).fill(success)])).toBe('warning')
    expect(view([{ ...success, firstMs: 60000 }, unknown])).toBe('normal')
    expect(view([unknown, interrupted])).toBe('warning')
    expect(view([unknown, unknown])).toBe('unknown')
  })
  it('distinguishes missing, empty and indeterminate requests', () => {
    expect(requestView(recent([]))).toMatchObject({ scope: 'none', empty: '请求数据受限', rate: '—' })
    expect(requestView({ ...recent([]), complete: true, limited: false })).toMatchObject({
      scope: 'none',
      empty: '此时段没有请求',
    })
    expect(requestView(recent([unknown]))).toMatchObject({
      scope: 'recent',
      state: 'unknown',
      rate: '—',
    })
    expect(() => requestView(recent([{ ...success, time: NaN }]))).toThrow()
  })
  it('keeps full-period metrics independent of recent state and does not fill nulls from samples', () => {
    const data: RequestHealth = {
      complete: true,
      limited: false,
      samples: [success, failure, failure],
      summary: { successRate: 98.3, firstMs: null, tps: 42 },
    }
    expect(requestView(data)).toMatchObject({
      scope: 'period',
      state: 'critical',
      rate: '98.30%',
      first: '—',
      speed: '42.0 t/s',
    })
    expect(requestView({ ...data, complete: false })).toMatchObject({
      scope: 'recent',
      rate: '33.33%',
      first: '1.50 s',
      speed: '15.0 t/s',
    })
  })
  it('counts server interruptions, ignores unknowns and uses measured values from successes', () => {
    const data = recent([
      success,
      { ...success, firstMs: 500, tps: 0 },
      { ...failure, firstMs: 999 },
      { ...unknown, tps: 200 },
      interrupted,
    ])
    expect(requestView(data)).toMatchObject({
      scope: 'recent',
      rate: '50.00%',
      first: '1.00 s',
      speed: '15.0 t/s',
    })
    expect(requestView(recent([failure]))).toMatchObject({ rate: '0.00%', first: '—', speed: '—' })
  })
  it('shows seconds in Shanghai, reports elapsed zero and never manufactures missing values', () => {
    expect(requestDetails({ ...failure, durationSec: 0, reason: '上游超时' })).toEqual([
      ['请求时间', '2026-02-26 04:02:03'],
      ['原因', '上游超时'],
      ['总耗时', '0.00 s'],
    ])
    expect(requestDetails(unknown).slice(1)).toEqual([
      ['首字延迟', '—'],
      ['输出速度', '—'],
      ['总耗时', '—'],
    ])
  })
  it('maps pointer hits to rendered ticks only, including both edges', () => {
    expect([9, 10, 16, 18, 23, 24].map((x) => requestAt(x, 10, 23, 2))).toEqual([
      null,
      0,
      0,
      1,
      1,
      null,
    ])
    expect(requestAt(11, 10, 14, 1)).toBe(0)
    expect(requestAt(18, 10, 14, 1)).toBeNull()
  })
})
