import { beforeEach, expect, it, vi } from 'vitest'
import { api, request } from '../shared'
import { metadata } from './domain'
import { changeKey, copySelected, getKeys } from './service'

vi.mock('../shared', () => ({ api: vi.fn(), request: vi.fn() }))
const read = vi.mocked(api)
const write = vi.mocked(request)
const signal = new AbortController().signal
const source = {
  user_id: 7,
  id: 10,
  key: 'mask******1234',
  tail: '1234',
  name: 'A',
  group: 'team',
  status: 1,
  created_time: 20,
  accessed_time: 25,
  expired_time: -1,
  remain_quota: 0,
  unlimited_quota: true,
  model_limits_enabled: true,
  model_limits: 'M1',
  allow_ips: null,
  allow_user_quota_query: false,
  cross_group_retry: false,
  auto_groups: null,
}
const key = metadata(source, 7)
const draft = { name: 'B', group: 'team2', expired_time: -1 }
const page = { total: 1, items: [source] }
beforeEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

it('reads every page of metadata, rejects duplicate ids and never prefetches plaintext', async () => {
  read
    .mockResolvedValueOnce({ total: 2, items: [source] })
    .mockResolvedValueOnce({ total: 2, items: [{ ...source, id: 11 }] })
  expect((await getKeys(7, signal)).map((k) => k.id)).toEqual([10, 11])
  expect(read.mock.calls.map(([path]) => path)).toEqual([
    '/api/token/?p=1&page_size=100',
    '/api/token/?p=2&page_size=100',
  ])
  read.mockResolvedValueOnce({ total: 2, items: [source, source] })
  await expect(getKeys(7, signal)).rejects.toThrow()
})

it('keeps status-only requests separate from full updates, then verifies using GET', async () => {
  const disabled = { ...source, status: 2 }
  read
    .mockResolvedValueOnce(source)
    .mockResolvedValueOnce(disabled)
    .mockResolvedValueOnce({ total: 1, items: [disabled] })
  const result = await changeKey(7, { kind: 'toggle', key }, 40, signal)
  expect(result.keys[0].status).toBe(2)
  expect(write).toHaveBeenCalledWith(
    '/api/token/?status_only=true',
    expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ id: 10, status: 2 }),
    }),
  )
  expect(read.mock.calls.slice(0, 2).map(([path]) => path)).toEqual(['/api/token/10', '/api/token/10'])
})

it('validates the latest row before editing, rejects readback with lost settings', async () => {
  read.mockResolvedValueOnce({ ...source, allow_ips: '127.0.0.1' })
  await expect(changeKey(7, { kind: 'edit', key, draft }, 40, signal)).rejects.toThrow()
  expect(write).not.toHaveBeenCalled()
  read.mockResolvedValueOnce(source).mockResolvedValueOnce({ ...source, ...draft, model_limits: '' })
  await expect(changeKey(7, { kind: 'edit', key, draft }, 40, signal)).rejects.toThrow()
  expect(write.mock.calls[0][0]).toBe('/api/token/')
  const payload = JSON.parse(String(write.mock.calls[0][1]?.body))
  expect(payload).toMatchObject({
    ...draft,
    allow_ips: null,
    model_limits: 'M1',
    allow_user_quota_query: false,
  })
  expect(payload).not.toHaveProperty('key')
  expect(payload).not.toHaveProperty('user_id')
})

it('does not retry a timed-out create or infer a new id from ordering', async () => {
  read.mockResolvedValueOnce(page)
  write.mockRejectedValueOnce(new Error('timeout'))
  await expect(changeKey(7, { kind: 'create', draft }, 40, signal)).rejects.toThrow('勿重复提交')
  expect(write).toHaveBeenCalledTimes(1)
  read
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ total: 2, items: [source, { ...source, ...draft, id: 12 }] })
  write.mockResolvedValueOnce({ success: true })
  const result = await changeKey(7, { kind: 'create', draft }, 40, signal)
  expect('created' in result && result.created?.id).toBe(12)
  expect(read.mock.calls.every(([path]) => !path.endsWith('/key'))).toBe(true)
})

it('verifies confirmed deletion by reloading the full list', async () => {
  read.mockResolvedValueOnce(source).mockResolvedValueOnce(page)
  await expect(changeKey(7, { kind: 'delete', key }, 40, signal)).rejects.toThrow('删除结果未能确认')
  expect(write).toHaveBeenCalledWith('/api/token/10', expect.objectContaining({ method: 'DELETE' }))
})

it('copies a single explicit selection through the clipboard only, rejecting a wrong suffix', async () => {
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  read
    .mockResolvedValueOnce({ key: 'fake-test-1234' })
    .mockResolvedValueOnce({ key: 'sk-fake-test-1234' })
    .mockResolvedValueOnce({ key: 'wrong' })
  await copySelected(key, signal)
  await copySelected(key, signal)
  await expect(copySelected(key, signal)).rejects.toThrow()
  expect(read).toHaveBeenCalledWith(
    '/api/token/10/key',
    expect.objectContaining({ method: 'POST', cache: 'no-store' }),
  )
  expect(writeText.mock.calls).toEqual([['sk-fake-test-1234'], ['sk-fake-test-1234']])
  vi.unstubAllGlobals()
})
