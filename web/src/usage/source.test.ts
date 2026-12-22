import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../shared'
import { DAY } from './domain'
import { readWindow } from './source'

vi.mock('../shared', () => ({ api: vi.fn() }))
const request = vi.mocked(api)
const range = { start: DAY, end: DAY + 300 }
function page(start: number, size: number, total: number) {
  return {
    total,
    items: Array.from({ length: size }, (_, i) => ({
      type: 2,
      request_id: `r${start + i}`,
      created_at: DAY,
      model_name: 'a/b',
    })),
  }
}
describe('usage / bounded member reads', () => {
  beforeEach(() => {
    request.mockReset()
  })
  it('loads 415 records in 100-row pages scoped to the member', async () => {
    const signal = new AbortController().signal
    for (let i = 0; i < 5; i++) request.mockResolvedValueOnce(page(i * 100, i === 4 ? 15 : 100, 415))
    const result = await readWindow(range, signal, 'a/b')
    expect(result.rows).toHaveLength(415)
    expect(result.complete).toBe(true)
    expect(request).toHaveBeenCalledTimes(5)
    expect(request).toHaveBeenLastCalledWith(
      `/api/log/self?type=2&p=5&page_size=100&start_timestamp=${range.start}&end_timestamp=${range.end}&model_name=a%2Fb`,
      { signal },
    )
  })
  it('stops after one page for oversized or long windows', async () => {
    request.mockResolvedValueOnce(page(0, 100, 501)).mockResolvedValueOnce(page(0, 100, 101))
    expect((await readWindow(range, new AbortController().signal)).complete).toBe(false)
    expect(
      (await readWindow({ ...range, end: range.start + 7 * DAY }, new AbortController().signal))
        .complete,
    ).toBe(false)
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('does not sum duplicate pages or mixed snapshots', async () => {
    for (const next of [page(0, 1, 101), page(100, 2, 102)]) {
      request.mockResolvedValueOnce(page(0, 100, 101)).mockResolvedValueOnce(next)
      const result = await readWindow(range, new AbortController().signal)
      expect(result.complete).toBe(false)
      expect(result.rows).toHaveLength(100)
    }
  })
  it('refuses records outside a requested model or date filter', async () => {
    request.mockResolvedValue(page(0, 1, 1))
    await expect(readWindow(range, new AbortController().signal, 'b')).rejects.toThrow('筛选范围外')
    await expect(
      readWindow({ ...range, start: range.start + 1 }, new AbortController().signal),
    ).rejects.toThrow('筛选范围外')
  })
})
