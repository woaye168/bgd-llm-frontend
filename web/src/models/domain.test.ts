import { describe, expect, it } from 'vitest'
import {
  batchSize,
  catalog,
  health,
  memberRows,
  preset,
  protocolList,
  share,
  short,
  splitCopy,
  summarize,
} from './domain'

describe('model directory', () => {
  it('preserves original descriptions and only splits old text at meaningful boundaries', () => {
    const source = '用途：编写工具\n规格: 支持长文本｜说明：需要授权'
    expect(splitCopy(source)).toEqual({ task: '编写工具', spec: '支持长文本', source })
    expect(splitCopy('研究文本，配合工具')).toMatchObject({ task: '研究文本', spec: '配合工具' })
    expect(splitCopy('不拆开的一整句。')).toMatchObject({ task: '不拆开的一整句。', spec: '' })
    expect(splitCopy()).toEqual({ source: '', task: '', spec: '' })
  })
  it('intersects by exact ID, de-duplicates rows and respects recommended order and paths', () => {
    const directory = catalog(
      {
        data: [
          { model_name: 'private' },
          { model_name: 'A', supported_endpoint_types: ['openai', 'openai'] },
          {
            model_name: 'B',
            description: '说明：仅限测试',
            supported_endpoint_types: ['openai-response', 'unknown'],
          },
          { model_name: 'A' },
        ],
        supported_endpoint: { openai: { path: '/custom/chat' }, unknown: { path: '//bad.example/' } },
        model_order: { recommended: ['private', 'B'] },
      },
      ['A', 'B', 'other'],
    )
    expect(directory.map((m) => m.name)).toEqual(['B', 'A'])
    expect(directory[0].protocols[1].path).toBeUndefined()
    expect(directory[1].protocols).toEqual([
      { type: 'openai', label: 'Chat Completions', path: '/custom/chat' },
    ])
    expect(protocolList(directory).map((p) => p.label)).toEqual([
      'Chat Completions',
      'Responses',
      'unknown',
    ])
    expect(catalog({ data: [] }, [])).toEqual([])
  })
  it('matches narrow, intermediate and full-width page sizes', () => {
    expect([320, 550, 551, 1179, 1180, 2560].map(batchSize)).toEqual([3, 3, 4, 4, 5, 5])
  })
  it('uses Shanghai calendar days, Monday week starts and inclusive bounds', () => {
    const now = Date.parse('2026-03-01T00:01:00+08:00') / 1000
    expect(preset(0, now)).toEqual({ start: now - 60, end: now })
    expect(preset(1, now)).toEqual({ start: now - 60 - 86400, end: now - 61 })
    expect(preset(2, now)).toEqual({ start: now - 60 - 6 * 86400, end: now })
    expect(preset(3, now)).toEqual({ start: now - 60, end: now })
    expect(preset(2, now + 86400).start).toBe(now + 86400 - 60)
  })
})

describe('shared team totals', () => {
  const models = catalog({ data: [{ model_name: 'a' }, { model_name: 'b' }, { model_name: 'c' }] }, [
    'a',
    'b',
    'c',
  ])
  const summary = summarize(models, [
    {
      id: 9,
      name: 'X',
      account: 'x**',
      models: [
        { model: 'a', requests: 2, tokens: 500 },
        { model: 'b', requests: 4, tokens: 50 },
        { model: 'hidden', requests: 3000, tokens: 2000 },
      ],
    },
    { id: 9, name: 'X', account: 'x**', models: [{ model: 'a', requests: 1, tokens: 10 }] },
    { id: 17, name: 'X', account: 'y**', models: [{ model: 'a', requests: 7, tokens: 0 }] },
    { id: 18, name: 'Z', account: 'z**', models: [{ model: 'b', requests: 1, tokens: 60 }] },
  ])
  it('joins duplicate IDs, distinguishes duplicate display names and drops invisible models', () => {
    expect(summary.entries.get('a')).toMatchObject({ requests: 10, tokens: 510, people: 2 })
    expect(summary.entries.get('c')?.people).toBe(0)
    expect(summary.persons.size).toBe(3)
    for (const key of ['requests', 'tokens'] as const) {
      expect([...summary.entries.values()].reduce((total, entry) => total + entry[key], 0)).toBe(
        [...summary.persons.values()].reduce((total, person) => total + person[key], 0),
      )
    }
  })
  it('keeps request favorite independent of the selected metric and divides by the full personal total', () => {
    expect(memberRows(summary, 'a', 'requests').map((row) => row.person.id)).toEqual([17, 9])
    const rows = memberRows(summary, 'a', 'tokens')
    expect(rows[0].person.favorite.model.name).toBe('b')
    expect(share(rows[0].usage.tokens, rows[0].person.tokens)).toBe('91.1%')
    expect(share(rows[1].usage.tokens, rows[1].person.tokens)).toBe('—')
    expect(memberRows(summary, '', 'requests')).toHaveLength(3)
    expect(short(17200)).toBe('1.72万')
    expect(short(127000000)).toBe('1.27亿')
  })
})

describe('real health samples', () => {
  const now = 100 * 3600 + 123
  it('maps real hours, uses the lowest-success sample in a shared hour, and grades the summary separately', () => {
    const result = health(
      {
        summary: { success_rate: 97.64, avg_tps: 15.4 },
        groups: [{ avg_ttft_ms: 670 }],
        series: [
          { ts: 99 * 3600, success_rate: 96, avg_ttft_ms: 2500 },
          { ts: 99 * 3600 + 10, success_rate: 99 },
          { ts: 98 * 3600, success_rate: 0 },
          { ts: 100 * 3600, success_rate: 100 },
          { ts: 101 * 3600, success_rate: 100 },
        ],
      },
      now,
    )
    expect(result.buckets).toHaveLength(24)
    expect(result.buckets.slice(-4).map((point) => point.state)).toEqual([
      'unknown',
      'critical',
      'good',
      'excellent',
    ])
    expect(result.buckets[22]).toMatchObject({
      multiple: true,
      rate: '96.00%',
      first: '2.50 s',
      speed: '—',
    })
    expect(result).toMatchObject({
      current: 'good',
      rate: '97.64%',
      first: '0.67 s',
      speed: '15.4 t/s',
    })
  })
  it('uses the same rate bands for high-latency hours and 24h totals', () => {
    for (const [rate, state] of [
      [100, 'excellent'],
      [99.96, 'good'],
      [90, 'good'],
      [89.99, 'warning'],
      [70, 'warning'],
      [69.99, 'critical'],
      [0, 'critical'],
      [-1, 'unknown'],
      [101, 'unknown'],
      [NaN, 'unknown'],
    ] as const) {
      const sample = { success_rate: rate, avg_ttft_ms: 27986, avg_tps: 148.5 }
      const result = health({ summary: sample, series: [{ ts: 80 * 3600, ...sample }] }, now)
      expect(result.current).toBe(state)
      expect(result.buckets[3].state).toBe(state)
      expect(result.buckets[22].state).toBe('unknown')
    }
  })
  it('does not infer the overall rate from a single hour or backfill an old point', () => {
    const result = health(
      {
        series: [
          { ts: 76 * 3600, success_rate: 80 },
          { ts: 100 * 3600, success_rate: 100, avg_ttft_ms: 0, avg_tps: 0 },
        ],
      },
      now,
    )
    expect(result.current).toBe('unknown')
    expect(result.buckets.filter((p) => p.state !== 'unknown')).toHaveLength(1)
    expect(result.buckets[23]).toMatchObject({ rate: '100.00%', first: '—', speed: '—' })
  })
  it('does not fabricate percentages, latency, speed, or average unweighted groups', () => {
    expect(
      health(
        {
          summary: { success_rate: 0, avg_tps: 0 },
          groups: [{ avg_ttft_ms: 220 }, { avg_ttft_ms: 1000 }],
        },
        now,
      ),
    ).toMatchObject({ rate: '0.00%', first: '—', speed: '—', current: 'critical' })
    expect(health({ summary: null }, now)).toMatchObject({
      current: 'unknown',
      rate: '—',
      first: '—',
      speed: '—',
    })
  })
})
