import { describe, expect, it } from 'vitest'
import {
  aggregate,
  align,
  buckets,
  clipped,
  currency,
  DAY,
  dayTotals,
  grade,
  HOUR,
  orderRows,
  parseLog,
  parsePage,
  preset,
  rankRows,
  rateLabel,
  reconcile,
  seconds,
  speed,
  subscriptionUsage,
  summary,
} from './domain'

const midnight = Date.parse('2024-03-01T00:00:00+08:00') / 1000
const log = (args: Record<string, unknown> = {}) =>
  parseLog({
    type: 2,
    created_at: midnight,
    token_id: 1,
    model_name: 'a',
    prompt_tokens: 100,
    completion_tokens: 5,
    quota: 0,
    is_stream: true,
    ...args,
  })
describe('usage / member log contract', () => {
  it('counts input plus output once and weights only reported input', () => {
    const a = log({ other: JSON.stringify({ cache_tokens: 90 }) }),
      b = log({ prompt_tokens: 900, other: { cache_tokens: 0 } }),
      c = log({ other: '{' })
    expect(aggregate([a, b, c])).toEqual({ requests: 3, tokens: 1115, rate: 9 })
    expect(aggregate([c, log({ prompt_tokens: 0, other: { cache_tokens: 0 } })])).toMatchObject({
      rate: null,
    })
    expect(log({ other: { cache_tokens: 101 } }).rate).toBeNull()
    expect(aggregate([log({ prompt_tokens: undefined })]).tokens).toBeNull()
  })
  it('uses raw thresholds, not rounded strings', () => {
    expect([null, 0, 0.01, 39.99, 40, 70, 90, 100, 101].map(grade)).toEqual([
      -1, 0, 1, 1, 2, 3, 4, 4, -1,
    ])
    expect(rateLabel(0.001, 1)).toBe('<0.1%')
    expect(rateLabel(39.99, 1)).toBe('<40.0%')
    expect([null, 0, 1, 2499, 2500, 4000, 8000, 15000].map(speed)).toEqual([-1, -1, 0, 0, 1, 2, 3, 4])
    expect(seconds(2499)).toBe('2.499')
  })
  it('keeps unknown states unknown and classifies actual stream failures', () => {
    expect(log({ other: '{' }).state.label).toBe('未记录')
    expect(log({ is_stream: false, other: { frt: 500 } }).first).toBeNull()
    expect(
      log({ other: { stream_status: { status: 'ok', end_reason: 'client_gone' } } }).state.detail,
    ).toContain('客户端断开')
    expect(log({ other: { stream_status: { status: 'error' } } }).state.label).toBe('中断')
    expect(log({ other: { stream_status: { status: 'ok' } } }).state.label).toBe('成功')
  })
  it('drops privileged/raw payload and URL query strings; preserves reported effort', () => {
    const row = log({
      other: {
        request_path: '/v1/test?k=discard#fragment',
        request_conversion: ['x', 'y'],
        reasoning_effort: 'xhigh',
        admin_info: { value: 'discard' },
      },
    })
    expect(row).toMatchObject({ path: '/v1/test', converted: true, effort: 'xhigh' })
    expect(JSON.stringify(row)).not.toContain('discard')
    expect(log({ other: { request_conversion: ['x', 4] } }).chain).toEqual([])
  })
  it('does not infer wallet, plan or savings from group or quota', () => {
    expect(log().billing.name).toBe('无额度扣减')
    expect(log({ quota: 5, group: 'a' }).billing.name).toBe('未记录')
    expect(log({ other: { billing_source: 'wallet' } }).billing.name).toBe('账户钱包')
    const charge = (id: number) =>
      log({
        other: {
          billing_source: 'subscription',
          subscription_id: String(id),
          subscription_plan_id: 4,
          subscription_used: 999,
          subscription_consumed: 8,
        },
      })
    expect(subscriptionUsage([charge(1), charge(2)], 1, midnight, midnight + 300)).toBe(8)
    expect(
      subscriptionUsage(
        [log({ other: { billing_source: 'subscription', subscription_plan_id: 4 } })],
        4,
        midnight,
        midnight,
      ),
    ).toBeNull()
  })
  it('uses the site conversion settings and keeps raw quota if missing', () => {
    const status = { quota_per_unit: 200, usd_exchange_rate: 3, price: 5 }
    expect(currency({ ...status, quota_display_type: 'CNY' })(500)).toBe('¥7.50')
    expect(currency({ ...status, quota_display_type: 'USD' })(500)).toBe('$2.50')
    expect(currency({})(500)).toBe('500 额度')
  })
  it('validates log windows rather than silently treating malformed data as zero', () => {
    expect(() => parsePage({ items: [], total: undefined })).toThrow()
    expect(() => parseLog({ type: 2 })).toThrow()
    expect(parsePage({ items: null, total: 0 })).toEqual({ rows: [], total: 0 })
    expect(() => summary([{ token_used: 30, count: 2 }], false)).toThrow()
  })
})
describe('usage / complete windows and filtered summaries', () => {
  it('uses Shanghai midnight, inclusive endpoints and reversed brushes', () => {
    expect(align(midnight - 1)).toBe(midnight - DAY)
    expect(preset(1, midnight + 30)).toEqual({ start: midnight - DAY, end: midnight - 1 })
    expect(preset(4, midnight + 30)).toEqual({ start: midnight, end: midnight + 30 })
    expect(clipped({ start: midnight + 31, end: midnight + 500 }, 300, 1, 0)).toEqual({
      start: midnight + 31,
      end: midnight + 500,
    })
    expect(clipped({ start: midnight, end: midnight + 500 }, 300, 0, 0).end).toBe(midnight + 299)
  })
  it('does not invent points on sparse time series; 12 five-minute buckets recompose the hour', () => {
    const rows = [log(), log({ created_at: midnight + 3599 })],
      p = { start: midnight, end: midnight + HOUR - 1 }
    const data = buckets(rows, p, 300, true)
    expect(data).toHaveLength(12)
    expect(data.reduce((sum, r) => sum + (r?.tokens ?? 0), 0)).toBe(210)
    expect(data[1]?.requests).toBe(0)
    expect(buckets(rows, p, 300, false)[1]).toBeNull()
    expect(buckets(rows, { start: midnight, end: midnight + 365 * DAY }, 300, true)).toEqual([])
  })
  it('keeps independent axes and merges by id across group and name changes', () => {
    const rows = [
      log({ token_name: 'updated' }),
      log({ token_name: 'before', group: 'different', model_name: 'b' }),
      log({ token_id: 2, token_name: 'updated' }),
    ]
    expect(rankRows(rows, { model: 'a', tokenId: 1 }, 'm')).toHaveLength(2)
    expect(rankRows(rows, { model: 'a', tokenId: 1 }, 'k')).toHaveLength(2)
    expect(rankRows(rows, {}, 'k')[0]).toMatchObject({ name: 'updated', requests: 2, tokens: 210 })
    expect(dayTotals(rows, { model: 'a', tokenId: 1 })).toEqual([
      { time: midnight, tokens: 105, requests: 1 },
    ])
  })
  it('treats absent or negative token ids as unassigned', () => {
    const rows = [log({ token_id: -1, token_name: 'a' }), log({ token_id: 0, token_name: 'b' })]
    expect(rankRows(rows, {}, 'k')[0]).toMatchObject({ id: 0, name: '未关联密钥', requests: 2 })
  })
  it('accepts name hints only when each model reconciles against stable ids', () => {
    const rows = [log(), log({ token_id: 2 })]
    const flow = summary([{ token_id: 1, model_name: 'a', count: 1, token_used: 105 }], true)
    expect(reconcile(rows, flow, { tokenId: 1 })).toEqual([rows[0]])
    expect(reconcile(rows, [...flow, ...flow], { tokenId: 1 })).toBeUndefined()
    expect(reconcile(rows, flow, { tokenId: 2 })).toBeUndefined()
  })
  it('does not rank page 1 in isolation, keeps unknown values last both ways', () => {
    const rows = Array.from({ length: 415 }, (_, i) => log({ prompt_tokens: i }))
    expect(orderRows(rows, 'tokens', -1).slice(0, 100)[0].tokens).toBe(419)
    expect(orderRows(rows, 'tokens', 1).slice(400)).toHaveLength(15)
    const missing = log({ prompt_tokens: null })
    for (const dir of [-1, 1] as const)
      expect(orderRows([missing, ...rows], 'tokens', dir).at(-1)).toBe(missing)
  })
})
