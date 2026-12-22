import { describe, expect, it } from 'vitest'
import { catalog, memberRows, preset, protocolList, share, short, summarize } from './domain'

describe('model directory', () => {
  it('keeps parameter lines intact and narrows only explicitly advertised member protocols', () => {
    const desc = '接入：仅使用 Responses\n思考强度：low / medium / high / xhigh / max（默认 high）'
    const one = (description: string, supported_endpoint_types = ['openai-response', 'openai']) =>
      catalog({ data: [{ model_name: 'example', description, supported_endpoint_types }] }, [
        'example',
      ])[0]
    expect(one(desc).source).toBe(desc)
    expect(one(desc).protocols.map((p) => p.type)).toEqual(['openai-response'])
    expect(one('只支持「responses」接口调用 | 可选思考强度').protocols).toHaveLength(1)
    expect(one('自选 Responses').protocols).toHaveLength(2)
    expect(one(desc, ['openai']).protocols.map((p) => p.type)).toEqual(['openai'])
  })
  it('uses vendor art independently from model color and falls back to initials', () => {
    const rows = catalog(
      {
        data: [
          { model_name: 'DeepSeek-X', vendor_id: 1 },
          { model_name: 'k3.1-demo', icon: 'Kimi' },
          { model_name: 'other', icon: 'https://example.org/custom.svg' },
        ],
        vendors: [{ id: 1, name: 'MiniMax', icon: 'Minimax.Color' }],
      },
      ['DeepSeek-X', 'k3.1-demo', 'other'],
    )
    expect(rows[0].tone).toBe('#4d6bfe')
    expect(rows[0].icon?.mono).toBe(false)
    expect(rows[0].vendor).toBe('MiniMax')
    expect(rows[1].tone).toContain('model-ink')
    expect(rows[1].icon?.mono).toBe(true)
    expect(rows[2].icon).toBeUndefined()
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
