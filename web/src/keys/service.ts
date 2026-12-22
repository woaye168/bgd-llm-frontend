import { useQuery } from '@tanstack/react-query'
import { api, request } from '../shared'
import {
  assertUnchanged,
  editBody,
  identifyNew,
  metadata,
  modelScope,
  newBody,
  pageSize,
  permittedModels,
  stateOf,
  validateName,
  type Draft,
  type KeyMeta,
} from './domain'

const base = '/api/token/'
type Raw = Parameters<typeof metadata>[0]
type KeyPage = { items: Raw[]; total: number }
const noStore = { cache: 'no-store' } as const

export async function getKeys(userId: number, signal: AbortSignal) {
  const keys: KeyMeta[] = []
  const ids = new Set<number>()
  let expected = -1
  for (let p = 1; p === 1 || keys.length < expected; p++) {
    const page = await api<KeyPage>(`${base}?p=${p}&page_size=${pageSize}`, { ...noStore, signal })
    if (
      !Array.isArray(page?.items) ||
      !Number.isSafeInteger(page.total) ||
      page.total < 0 ||
      (p > 1 && page.total !== expected) ||
      (!page.items.length && page.total > keys.length)
    ) {
      throw new Error('密钥列表不完整，请刷新后重试。')
    }
    expected = page.total
    for (const raw of page.items) {
      const item = metadata(raw, userId)
      if (ids.has(item.id) || keys.length >= expected) throw new Error('密钥列表有变化，请刷新后重试。')
      ids.add(item.id)
      keys.push(item)
    }
  }
  return keys
}

export function useGroupModels(userId: number, ownGroup: string, group: string, key?: KeyMeta) {
  const scope = modelScope(group, ownGroup, key)
  return useQuery({
    queryKey: ['keys', userId, 'models', scope],
    enabled: scope.length > 0,
    staleTime: 60000,
    queryFn: async ({ signal }) =>
      Promise.all(
        scope.map(async (g) => {
          const rows = await api<string[]>(`/api/user/models?group=${encodeURIComponent(g)}`, { signal })
          if (!Array.isArray(rows) || rows.some((id) => typeof id !== 'string'))
            throw new Error('模型列表不可用。')
          return rows
        }),
      ),
    select: (rows) => permittedModels(rows, key),
  })
}

// No mutation retries. A lost response may already have committed on the server.
export type Change =
  | { kind: 'create'; draft: Draft }
  | { kind: 'edit'; key: KeyMeta; draft: Draft }
  | { kind: 'toggle'; key: KeyMeta }
  | { kind: 'delete'; key: KeyMeta }

export async function changeKey(userId: number, change: Change, now: number, signal: AbortSignal) {
  const options = { ...noStore, signal }
  const send = (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) =>
    request(path, {
      ...options,
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const refresh = () => getKeys(userId, signal)
  if (change.kind === 'create') {
    const before = await refresh()
    const error = validateName(change.draft.name, before)
    if (error) throw new Error(error)
    try {
      await send('POST', base, newBody(change.draft))
      const keys = await refresh()
      const created = identifyNew(before, keys, change.draft)
      return { keys, created, message: created ? '' : '已创建，但无法唯一定位新记录，请从列表核对。' }
    } catch {
      throw new Error('创建结果未能确认，请先刷新核对列表，勿重复提交。')
    }
  }
  const { key } = change
  const path = base + key.id
  const read = async () => metadata(await api<Raw>(path, options), userId)
  const latest = await read()
  assertUnchanged(key, latest)
  if (change.kind === 'delete') {
    await send('DELETE', path)
    const keys = await refresh()
    if (keys.some((k) => k.id === key.id)) throw new Error('删除结果未能确认，请刷新列表。')
    return { keys, message: '密钥已删除' }
  }
  let expected: KeyMeta
  let message: string
  if (change.kind === 'toggle') {
    const active = stateOf(latest, now) === '已启用'
    const status = active ? 2 : 1
    if (!active && latest.expired_time !== -1 && latest.expired_time <= now)
      throw new Error('请先修改已过期的有效期。')
    if (!active && !latest.unlimited_quota && latest.remain_quota <= 0)
      throw new Error('额度已耗尽，请在旧版调整额度。')
    if (![1, 2, 3, 4].includes(latest.status)) throw new Error('未知的密钥状态，请前往旧版检查。')
    await send('PUT', base + '?status_only=true', { id: latest.id, status })
    expected = { ...latest, status }
    message = `${active ? '已禁用' : '已启用'} ${key.name}`
  } else {
    const body = editBody(latest, change.draft)
    await send('PUT', base, body)
    expected = { ...latest, ...body, auto_groups: body.group === 'auto' ? latest.auto_groups : null }
    message = key.group === body.group ? '修改已保存' : '已切换到' + body.group
  }
  const verified = await read()
  assertUnchanged(expected, verified)
  return { keys: await refresh(), message }
}

// Copy only from an explicit action. Keep the plaintext out of the DOM, query cache, errors and storage.
export async function copySelected(key: KeyMeta, signal: AbortSignal) {
  if (!navigator.clipboard?.writeText) throw new Error('请在 HTTPS 环境中允许访问剪贴板。')
  const result = await api<{ key: string }>(`${base}${key.id}/key`, { ...noStore, method: 'POST', signal })
  const text = result?.key
  if (
    signal.aborted ||
    !text ||
    typeof text !== 'string' ||
    /[*•\s]/.test(text) ||
    (key.tail && !text.endsWith(key.tail))
  ) {
    throw new Error('无法确认密钥，请刷新列表。')
  }
  await navigator.clipboard.writeText(text.startsWith('sk-') ? text : `sk-${text}`)
}
