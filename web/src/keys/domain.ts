export const pageSize = 100
export const periods = ['今天', '昨天', '近 7 天', '近 30 天', '本月']
export const statuses = ['全部', '已启用', '已禁用']
export const connections = [
  ['Chat Completions', '/v1'],
  ['Responses', '/v1'],
  ['Messages', ''],
  ['Gemini', '/v1beta'],
] as const

export type KeyMeta = {
  id: number
  name: string
  group: string
  status: number
  tail: string
  created_time: number
  accessed_time: number
  expired_time: number
  remain_quota: number
  unlimited_quota: boolean
  model_limits_enabled: boolean
  model_limits: string
  allow_ips: string | null
  allow_user_quota_query: boolean
  auto_groups: string[] | null
  cross_group_retry: boolean
}
export type Draft = Pick<KeyMeta, 'name' | 'group' | 'expired_time'>
export type Flow = { token_id?: number; count: number; token_used: number }
export type Totals = { requests: number; tokens: number }
export type Sort = 'last' | 'name' | 'requests' | 'tokens'
export type Selection = {
  search: string
  status: number
  sort: Sort
  order: number
  page: number
  fresh?: number
}
export const initialSelection: Selection = { search: '', status: 0, sort: 'last', order: -1, page: 0 }

export function windowSeconds(now: number, period: number) {
  const today = Math.floor((now + 28800) / 86400) * 86400 - 28800
  const days = [0, 1, 6, 29, new Date((now + 28800) * 1000).getUTCDate() - 1][period] ?? 0
  return { start: today - days * 86400, end: period === 1 ? today - 1 : now }
}

export function gatewayRoot(value: string) {
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.search || url.hash || url.username || url.password)
      return ''
    return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/(?:v1|v1beta)$/, '')
  } catch {
    return ''
  }
}

// Never cache a raw token response. The only displayable part of `key` is its masked suffix.
export function metadata(row: KeyMeta & { key?: string; user_id?: number }, userId: number): KeyMeta {
  if (
    !row ||
    !Number.isSafeInteger(row.id) ||
    row.id <= 0 ||
    (row.user_id != null && row.user_id !== userId) ||
    typeof row.name !== 'string' ||
    typeof row.group !== 'string' ||
    !Number.isInteger(row.status)
  ) {
    throw new Error('密钥记录不完整，请刷新列表。')
  }
  const tail = typeof row.key === 'string' ? (/[*•][^*•\s]*([^*•\s]{4})$/.exec(row.key)?.[1] ?? '') : ''
  const {
    id,
    name,
    group,
    status,
    created_time,
    accessed_time,
    expired_time,
    remain_quota,
    unlimited_quota,
    model_limits_enabled,
    model_limits,
    allow_ips,
    allow_user_quota_query,
    auto_groups,
    cross_group_retry,
  } = row
  return {
    id,
    name,
    group,
    status,
    tail,
    created_time,
    accessed_time,
    expired_time,
    remain_quota,
    unlimited_quota,
    model_limits_enabled,
    model_limits,
    allow_ips,
    allow_user_quota_query,
    auto_groups,
    cross_group_retry,
  }
}

export function totals(rows: Flow[]) {
  if (!Array.isArray(rows)) throw new Error('用量数据不可用。')
  const result = new Map<number, Totals>()
  for (const row of rows) {
    const id = row.token_id
    if (!id) continue // Unattributed historical records cannot be assigned by name.
    if (!Number.isSafeInteger(row.count) || !Number.isSafeInteger(row.token_used))
      throw new Error('用量数据不完整。')
    const entry = result.get(id) ?? { requests: 0, tokens: 0 }
    entry.requests += row.count
    entry.tokens += row.token_used
    result.set(id, entry)
  }
  return result
}

export function stateOf(key: KeyMeta, now: number) {
  if (key.status === 2) return '已禁用'
  if (key.status === 3 || (key.expired_time > 0 && key.expired_time <= now)) return '已过期'
  if (key.status === 4 || (!key.unlimited_quota && key.remain_quota <= 0)) return '额度已耗尽'
  return key.status === 1 ? '已启用' : '状态未知'
}

export function keyRows(
  keys: KeyMeta[],
  usage: Map<number, Totals> | undefined,
  sel: Selection,
  now: number,
) {
  const search = sel.search.trim().toLowerCase()
  const rows = keys
    .filter((key) => {
      const enabled = stateOf(key, now) === '已启用'
      return (
        (!sel.status || enabled === (sel.status === 1)) &&
        (!search || key.name.toLowerCase().includes(search) || key.tail.toLowerCase().includes(search))
      )
    })
    .map((key) => {
      const stat = usage?.get(key.id)
      // New API initializes accessed_time to created_time even for an unused token.
      const last = key.accessed_time > key.created_time ? key.accessed_time : 0
      return { ...key, last, tokens: stat?.tokens ?? 0, requests: stat?.requests ?? 0 }
    })
  const { order, sort, fresh } = sel
  rows.sort((a, b) => {
    if (a.id === fresh || b.id === fresh) return Number(b.id === fresh) - Number(a.id === fresh)
    const delta =
      sort === 'name' ? a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) : a[sort] - b[sort]
    return order * delta || b.id - a.id
  })
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(pages - 1, Math.max(0, sel.page))
  return { rows, page, pages, visible: rows.slice(page * pageSize, (page + 1) * pageSize) }
}

export function modelScope(group: string, ownGroup: string, token?: KeyMeta) {
  if (group === 'auto' && token?.group === 'auto' && token.auto_groups?.length) {
    return [...new Set(token.auto_groups.filter(Boolean))]
  }
  return [group || ownGroup].filter(Boolean)
}

export function permittedModels(groups: string[][], token?: KeyMeta) {
  const allow = token?.model_limits_enabled
    ? new Set((token.model_limits ?? '').split(',').map((s) => s.trim()))
    : null
  return [...new Set(groups.flat())].filter((id) => id && (!allow || allow.has(id)))
}

export function validateName(name: string, keys: KeyMeta[], id?: number) {
  if (!name.trim()) return '请填写密钥名称。'
  if (new TextEncoder().encode(name).byteLength > 50 || (name.length > 32 && !id))
    return '名称最多 32 个字符，且不超过 50 字节。'
  return keys.some((key) => key.name === name && key.id !== id) ? '已存在同名密钥，请换一个名称。' : ''
}

export function newBody(draft: Draft) {
  return {
    name: draft.name,
    group: draft.group,
    expired_time: draft.expired_time,
    unlimited_quota: true,
    remain_quota: 0,
    model_limits_enabled: false,
    model_limits: '',
    allow_ips: '',
    cross_group_retry: false,
    allow_user_quota_query: false,
  }
}

// A successful rc.53 POST has no id. Any concurrent change makes automatic association unsafe.
export function identifyNew(before: KeyMeta[], after: KeyMeta[], draft: Draft) {
  const old = new Set(before.map((key) => key.id))
  const added = after.filter((key) => !old.has(key.id))
  if (
    added.length !== 1 ||
    after.length !== before.length + 1 ||
    after.filter((k) => k.name === draft.name).length !== 1
  )
    return
  const key = added[0]
  return key &&
    key.name === draft.name &&
    key.group === draft.group &&
    key.expired_time === draft.expired_time
    ? key
    : undefined
}

export function editBody(key: KeyMeta, draft: Draft) {
  const {
    id,
    remain_quota,
    unlimited_quota,
    model_limits_enabled,
    model_limits,
    allow_ips,
    allow_user_quota_query,
    cross_group_retry,
    auto_groups,
  } = key
  if (
    !Number.isSafeInteger(remain_quota) ||
    typeof unlimited_quota !== 'boolean' ||
    !Number.isSafeInteger(key.expired_time) ||
    typeof model_limits_enabled !== 'boolean' ||
    typeof model_limits !== 'string' ||
    !(allow_ips === null || typeof allow_ips === 'string') ||
    typeof allow_user_quota_query !== 'boolean' ||
    typeof cross_group_retry !== 'boolean' ||
    !(
      auto_groups === null ||
      (Array.isArray(auto_groups) && auto_groups.every((x) => typeof x === 'string'))
    ) ||
    (key.group !== 'auto' && (cross_group_retry || auto_groups?.length))
  ) {
    throw new Error('无法无损保留这把密钥的设置，请前往旧版编辑。')
  }
  // rc.53 preserves auto_groups when omitted. Never pass masked key, status or read-only fields.
  return {
    id,
    name: draft.name,
    group: draft.group,
    expired_time: draft.expired_time,
    remain_quota,
    unlimited_quota,
    model_limits_enabled,
    model_limits,
    allow_ips,
    allow_user_quota_query,
    cross_group_retry: draft.group === 'auto' && cross_group_retry,
  }
}

export function assertUnchanged(before: KeyMeta, current: KeyMeta) {
  const fields = [
    'id',
    'name',
    'tail',
    'created_time',
    'group',
    'expired_time',
    'status',
    'remain_quota',
    'unlimited_quota',
    'model_limits_enabled',
    'model_limits',
    'allow_ips',
    'allow_user_quota_query',
    'cross_group_retry',
    'auto_groups',
  ] as const
  if (fields.some((field) => JSON.stringify(before[field]) !== JSON.stringify(current[field]))) {
    throw new Error('密钥设置或额度已变化，请刷新列表后重新操作。')
  }
}
