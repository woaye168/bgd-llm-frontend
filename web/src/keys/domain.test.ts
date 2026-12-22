import { describe, expect, it } from 'vitest'
import {
  assertUnchanged,
  connections,
  editBody,
  gatewayRoot,
  identifyNew,
  initialSelection,
  keyRows,
  metadata,
  modelScope,
  newBody,
  permittedModels,
  stateOf,
  totals,
  validateName,
  windowSeconds,
  type KeyMeta,
} from './domain'

const key: KeyMeta = {
  id: 4,
  name: '普通-终端',
  group: 'A',
  status: 1,
  tail: '2304',
  created_time: 10,
  accessed_time: 105,
  expired_time: -1,
  remain_quota: 235,
  unlimited_quota: false,
  model_limits_enabled: true,
  model_limits: 'M1,M2',
  allow_ips: '127.0.0.1',
  allow_user_quota_query: false,
  auto_groups: null,
  cross_group_retry: false,
}
const draft = { name: '新建', group: 'B', expired_time: -1 }
const now = Date.parse('2026-03-01T00:01:00+08:00') / 1000

describe('接入与身份范围', () => {
  it('保留四个独立入口，不重复版本路径', () => {
    const root = gatewayRoot('https://example.org/gateway/v1/')
    expect(connections.map(([, path]) => root + path)).toEqual([
      'https://example.org/gateway/v1',
      'https://example.org/gateway/v1',
      'https://example.org/gateway',
      'https://example.org/gateway/v1beta',
    ])
    expect(gatewayRoot('https://example.org/?x=1')).toBe('')
  })
  it('仅取本人掩码尾号，缓存不含 key 字段', () => {
    const item = metadata({ ...key, key: 'unit******xyz123', user_id: 3 }, 3)
    expect(item).not.toHaveProperty('key')
    expect(item.tail).toBe('z123')
    expect(metadata({ ...key, key: 'unmasked' }, 3).tail).toBe('')
    expect(() => metadata({ ...key, user_id: 4 }, 3)).toThrow()
  })
  it('自动组与密钥白名单取交集，空组使用本人组', () => {
    const auto = { ...key, group: 'auto', auto_groups: ['A', 'C'] }
    expect(modelScope('', 'D')).toEqual(['D'])
    expect(modelScope('auto', 'D', auto)).toEqual(['A', 'C'])
    expect(modelScope('D', 'D', auto)).toEqual(['D'])
    expect(
      permittedModels(
        [
          ['M1', 'M3'],
          ['M1', 'M2'],
        ],
        auto,
      ),
    ).toEqual(['M1', 'M2'])
  })
})

describe('密钥用量、排序和分页', () => {
  it('跨月时采用上海时间和闭区间 Unix 秒', () => {
    expect(windowSeconds(now, 0)).toEqual({ start: now - 60, end: now })
    expect(windowSeconds(now, 1)).toEqual({ start: now - 60 - 86400, end: now - 61 })
    expect(windowSeconds(now, 2)).toEqual({ start: now - 60 - 6 * 86400, end: now })
    expect(windowSeconds(now, 4)).toEqual(windowSeconds(now, 0))
  })
  it('按 ID 跨组相加，今日零用量并不会重置最后使用', () => {
    const agg = totals([
      { token_id: 4, count: 2, token_used: 20 },
      { token_id: 4, count: 8, token_used: 35 },
      { count: 1, token_used: 6 },
    ])
    expect(agg.size).toBe(1)
    expect(agg.get(4)).toEqual({ requests: 10, tokens: 55 })
    expect(keyRows([key], new Map(), initialSelection, now).visible[0].last).toBe(105)
    const fresh = { ...key, accessed_time: key.created_time }
    expect(keyRows([fresh], agg, initialSelection, now).visible[0].last).toBe(0)
  })
  it('先排序和筛选全集再固定每页 100，删除末页后回退', () => {
    const all = Array.from({ length: 128 }, (_, i) => ({
      ...key,
      id: i + 1,
      name: `demo-${i + 1}`,
      tail: String(i + 1).padStart(4, '0'),
    }))
    const sorted = { ...initialSelection, sort: 'name' as const, order: 1 }
    expect(keyRows(all, undefined, sorted, now).visible).toHaveLength(100)
    const second = keyRows(all, undefined, { ...sorted, page: 1 }, now)
    expect(second.visible).toHaveLength(28)
    expect(second.visible[0].name).toBe('demo-101')
    expect(keyRows(all.slice(0, 100), undefined, { ...sorted, page: 1 }, now).page).toBe(0)
    expect(keyRows(all, undefined, { ...sorted, search: '0123' }, now).rows.map((k) => k.id)).toEqual([123])
    const counts = new Map([
      [1, { tokens: 100, requests: 1 }],
      [101, { tokens: 3, requests: 2 }],
    ])
    expect(keyRows(all, counts, { ...initialSelection, sort: 'requests' }, now).visible[0].id).toBe(101)
    expect(keyRows(all, counts, { ...initialSelection, sort: 'tokens' }, now).visible[0].id).toBe(1)
  })
  it('区分耗尽、过期、禁用与无限额度', () => {
    expect(stateOf({ ...key, remain_quota: 0 }, now)).toBe('额度已耗尽')
    expect(stateOf({ ...key, remain_quota: 0, unlimited_quota: true }, now)).toBe('已启用')
    expect(stateOf({ ...key, expired_time: now }, now)).toBe('已过期')
    expect(stateOf({ ...key, status: 2 }, now)).toBe('已禁用')
  })
})

describe('rc.53 写入约束', () => {
  it('创建仅接受唯一新增且同名、分组和期限一致的项，不能猜第一条', () => {
    const added = { ...key, ...draft, id: 6 }
    expect(identifyNew([key], [key, added], draft)).toEqual(added)
    expect(identifyNew([key], [added, key, { ...key, id: 8 }], draft)).toBeUndefined()
    expect(identifyNew([key], [key, { ...added, expired_time: 99 }], draft)).toBeUndefined()
    expect(identifyNew([key], [key], draft)).toBeUndefined()
    expect(newBody(draft)).not.toHaveProperty('key')
  })
  it('拒绝同名与 UTF-8 超长名称', () => {
    expect(validateName('名'.repeat(17), [key])).not.toBe('')
    expect(validateName(key.name, [key])).not.toBe('')
    expect(validateName(key.name, [key], key.id)).toBe('')
  })
  it('普通编辑不得抹掉隐藏设置或回传无关字段；不支持无损时拒绝提交', () => {
    const payload = editBody(key, draft)
    expect(payload).toEqual({
      ...draft,
      id: 4,
      remain_quota: 235,
      unlimited_quota: false,
      model_limits_enabled: true,
      model_limits: 'M1,M2',
      allow_ips: '127.0.0.1',
      allow_user_quota_query: false,
      cross_group_retry: false,
    })
    expect(() => editBody({ ...key, allow_ips: undefined } as unknown as KeyMeta, draft)).toThrow()
    expect(() => assertUnchanged(key, { ...key, remain_quota: 200 })).toThrow()
    expect(() => assertUnchanged(key, { ...key, accessed_time: 120 })).not.toThrow()
    const auto = { ...key, group: 'auto', cross_group_retry: true, auto_groups: ['A'] }
    expect(editBody(auto, auto).cross_group_retry).toBe(true)
    expect(editBody(auto, auto)).not.toHaveProperty('auto_groups')
    expect(editBody(auto, draft).cross_group_retry).toBe(false)
  })
})
