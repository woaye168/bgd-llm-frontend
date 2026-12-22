import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, dateTime, Icon, toast, type PageProps } from '../shared'
import {
  initialSelection,
  keyRows,
  pageSize,
  periods,
  stateOf,
  statuses,
  totals,
  windowSeconds,
  type Draft,
  type Flow,
  type KeyMeta,
  type Selection,
  type Sort,
} from './domain'
import { changeKey, copySelected, getKeys, type Change } from './service'
import { Dialog, Editor, groupLabel, QuickGroup, Segments } from './Editor'
import { AddressBar, Guide, jumpGuide, reducedMotion } from './Guide'

const count = (value: number) => value.toLocaleString('en-US')
const short = (n: number) =>
  n >= 99999950
    ? (Math.round(n / 1e6) / 100).toFixed(2) + '亿'
    : n >= 1e4
      ? (Math.round(n / 100) / 100).toFixed(2) + '万'
      : count(n)
type Panel =
  | { kind: 'editor'; token?: KeyMeta }
  | { kind: 'created' | 'delete'; token: KeyMeta }
  | { kind: 'switch'; token: KeyMeta; draft: Draft }
type Menu = { token: KeyMeta; anchor: HTMLElement }

function LastUsed({ last, created_time }: { last: number; created_time: number }) {
  if (!last) return created_time ? '从未使用' : '—'
  const text = dateTime(last)
  return (
    <time dateTime={`${text.replace(' ', 'T')}+08:00`}>
      {text.slice(0, 10)} <span>{text.slice(11)}</span>
    </time>
  )
}

export default function Keys({ user, now, filters, config, navigate, status }: PageProps) {
  const cache = useQueryClient()
  const [selection, select] = useState<Selection>(initialSelection)
  const [period, setPeriod] = useState(0)
  const [chosen, choose] = useState<number>()
  const [panel, show] = useState<Panel>()
  const [menu, open] = useState<Menu>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const operation = useRef<AbortController | null>(null)
  const section = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const direction = useRef(0)
  const listKey = ['keys', user.id, 'list'] as const
  const query = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => getKeys(user.id, signal),
    staleTime: 0,
  })
  const keys = query.data ?? []
  const groupQuery = useQuery({
    queryKey: ['keys', user.id, 'groups'],
    queryFn: async ({ signal }) =>
      Object.keys(await api<Record<string, unknown>>('/api/user/self/groups', { signal })).filter(Boolean),
  })
  const groups = groupQuery.data ?? []
  const { start, end } = windowSeconds(now, period)
  const flow = useQuery({
    queryKey: ['keys', user.id, 'flow', start, end],
    enabled: status.enable_data_export !== false && keys.length > 0,
    queryFn: async ({ signal }) =>
      totals(
        await api<Flow[]>(`/api/data/flow/self?start_timestamp=${start}&end_timestamp=${end}`, { signal }),
      ),
  })
  const timestamps = { start, end }
  const usage = flow.isError || status.enable_data_export === false ? undefined : flow.data
  const { page, pages, rows, visible } = useMemo(
    () => keyRows(keys, usage, selection, now),
    [keys, usage, selection, now],
  )
  const current = keys.find((k) => k.id === chosen)
  const filtered = !!(selection.search.trim() || selection.status)
  const close = () => {
    show(undefined)
    setError('')
  }
  useEffect(
    () => () => {
      operation.current?.abort()
    },
    [user.id],
  )
  useEffect(() => {
    if (filters.tutorial && !query.isPending) jumpGuide()
  }, [filters.tutorial, query.isPending])
  useLayoutEffect(() => {
    if (!reducedMotion())
      body.current?.animate(
        [
          {
            opacity: 0.55,
            transform: `translate(${direction.current * 8}px,${direction.current ? 0 : 4}px)`,
          },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 185, easing: 'ease-out' },
      )
    if (
      direction.current &&
      section.current &&
      section.current.getBoundingClientRect().top < (document.querySelector('header')?.offsetHeight ?? 0)
    ) {
      section.current.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'instant' : 'smooth' })
    }
    direction.current = 0
  }, [selection, period])

  function filter(patch: Partial<Selection>) {
    select((prev) => ({ ...prev, fresh: undefined, page: 0, ...patch }))
  }
  function turn(next: number) {
    direction.current = Math.sign(next - page)
    filter({ page: next })
  }
  function sortBy(field: Sort, text: string) {
    const active = selection.sort === field
    return (
      <button
        className="plain"
        aria-label={`按${text}排序`}
        aria-pressed={active}
        onClick={() => filter({ sort: field, order: active ? -selection.order : field === 'name' ? 1 : -1 })}
      >
        {text}
        {active ? selection.order < 0 ? '↓' : '↑' : <Icon name="kSort" />}
      </button>
    )
  }
  function create() {
    if (busy) return
    if (!query.data || query.isError || !groups.length || groupQuery.isError) {
      toast('列表或分组未就绪，请刷新后重试。')
      return
    }
    show({ kind: 'editor' })
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setError('')
    try {
      await action(controller.signal)
    } catch (e) {
      if (controller.signal.aborted) return
      const message = e instanceof Error ? e.message : '操作结果未能确认，请刷新核对。'
      if (panel) setError(message)
      else toast(message)
    } finally {
      operation.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  function copy(token: KeyMeta) {
    return run(async (signal) => {
      try {
        await copySelected(token, signal)
      } catch {
        throw new Error('密钥复制失败，请确认登录状态及浏览器剪贴板权限。')
      }
      if (signal.aborted) return
      choose(token.id)
      close()
      toast('已复制到剪贴板')
    })
  }
  function save(change: Change) {
    return run(async (signal) => {
      try {
        const result = await changeKey(user.id, change, now, signal)
        if (signal.aborted) return
        await cache.cancelQueries({ queryKey: listKey })
        if (signal.aborted) return
        cache.setQueryData(listKey, result.keys)
        void cache.invalidateQueries({ type: 'inactive', refetchType: 'none' })
        close()
        if (result.message) toast(result.message)
        if (change.kind === 'create') {
          const created = 'created' in result ? result.created : undefined
          filter({ search: '', status: 0, fresh: created?.id })
          choose(created?.id)
          if (created) show({ kind: 'created', token: created })
        } else if (change.kind === 'delete') {
          if (change.key.id === chosen) choose(undefined)
        } else if (change.kind === 'edit') {
          const next = { ...selection, fresh: undefined }
          let index = keyRows(result.keys, usage, next, now).rows.findIndex((k) => k.id === change.key.id)
          if (index < 0 && next.search) {
            next.search = ''
            index = keyRows(result.keys, usage, next, now).rows.findIndex((k) => k.id === change.key.id)
          }
          select({ ...next, page: index < 0 ? page : Math.floor(index / pageSize) })
        }
      } catch (e) {
        if (!signal.aborted) void cache.invalidateQueries({ queryKey: listKey })
        throw e
      }
    })
  }
  function switchGroup(token: KeyMeta, group: string) {
    open(undefined)
    if (group === (token.group || user.group) || !groups.includes(group)) return
    const draft = { name: token.name, group, expired_time: token.expired_time }
    if (token.group === 'auto' && (token.auto_groups?.length || token.cross_group_retry)) {
      show({ kind: 'switch', token, draft })
    } else void save({ kind: 'edit', key: token, draft })
  }
  const dialog = { close, error, busy }
  const clear = () => filter({ search: '', status: 0 })
  const chip = (text: string, icon: string, remove: () => void) => (
    <button className="chip" aria-label={`移除筛选：${text}`} onClick={remove}>
      <Icon name={icon} />
      <span>{text}</span>
      <Icon name="x" />
    </button>
  )

  return (
    <>
      <AddressBar gateway={config.gateway} />
      <div className="kLayout">
        <section ref={section} className="card kPanel" aria-label="我的密钥列表">
          <div className="kFilters">
            <div className="kFind">
              <Icon name="kSearch" />
              <input
                type="search"
                aria-label="搜索密钥名称或尾号"
                placeholder="搜索名称或尾号"
                value={selection.search}
                onChange={(e) => filter({ search: e.target.value })}
              />
            </div>
            <div id="kStatus">
              <Segments
                label="状态"
                values={statuses}
                selected={selection.status}
                set={(v) => filter({ status: v })}
              />
            </div>
            <div id="kPeriod">
              <Segments
                label="用量时间"
                values={periods}
                selected={period}
                set={(v) => {
                  setPeriod(v)
                  filter({})
                }}
              />
            </div>
            <button
              className="primary kNew"
              disabled={busy || query.isPending || groupQuery.isPending}
              onClick={create}
            >
              <Icon name="plus" />
              创建密钥
            </button>
          </div>
          {query.isError && (
            <div className="kNone" role="alert">
              密钥列表未能更新。
              <button className="plain blue" onClick={() => query.refetch()}>
                重新加载
              </button>
            </div>
          )}
          {(groupQuery.isError || groupQuery.data?.length === 0) && (
            <div className="row" style={{ paddingInline: 16 }}>
              <small>分组暂不可用。</small>
              <button className="plain blue" onClick={() => groupQuery.refetch()}>
                重试
              </button>
            </div>
          )}
          {keys.length > 0 && (flow.isError || status.enable_data_export === false) && (
            <div className="row" style={{ paddingInline: 16 }}>
              <small>时段用量暂不可用。</small>
              {status.enable_data_export !== false && (
                <button className="plain blue" onClick={() => flow.refetch()}>
                  重试
                </button>
              )}
            </div>
          )}
          <div id="keyRows" aria-busy={busy || query.isPending}>
            {query.isPending ? (
              <div className="kNone" role="status">
                正在加载密钥…
              </div>
            ) : visible.length ? (
              <>
                <div className="kLine kLabel">
                  {sortBy('name', '名称')}
                  <span>密钥</span>
                  <span>分组</span>
                  {sortBy('tokens', 'Token 用量')}
                  {sortBy('requests', '请求次数')}
                  {sortBy('last', '最后使用')}
                  <span>状态</span>
                  <span>操作</span>
                </div>
                <div className="kBody" ref={body}>
                  {visible.map((token) => {
                    const { id, name, group, tail, expired_time, tokens, requests } = token
                    const state = stateOf(token, now)
                    const enabled = state === '已启用'
                    const go = () => navigate('usage', { ...timestamps, tokenId: id })
                    const disabled = busy || query.isError
                    return (
                      <div
                        key={id}
                        data-key={id}
                        className={`kLine kRecord${enabled ? '' : ' kOff'}${chosen === id ? ' kSelected' : ''}`}
                      >
                        <div className="kIdentity">
                          <button
                            title={`编辑密钥：${name}`}
                            className="plain"
                            disabled={disabled}
                            onClick={() => show({ kind: 'editor', token })}
                          >
                            <b>{name}</b>
                            <Icon name="kEdit" />
                          </button>
                          {expired_time > 0 && (
                            <small title={`${dateTime(expired_time)} 到期`}>
                              {dateTime(expired_time).slice(0, 10)} 到期
                            </small>
                          )}
                          {state !== '已禁用' && !enabled && <small>{state}</small>}
                        </div>
                        <button
                          className="plain kCopy"
                          aria-label={`复制 ${name} 的密钥`}
                          disabled={disabled}
                          title="复制密钥"
                          onClick={() => copy(token)}
                        >
                          <span>•••• {tail || '••••'}</span>
                          <Icon name="copy" />
                        </button>
                        <button
                          title="切换分组"
                          className={`kGroup${/gpt/i.test(group || user.group) ? ' kGPT' : ''}`}
                          aria-haspopup="true"
                          disabled={disabled || !groups.length || groupQuery.isError}
                          onClick={(e) => open({ token, anchor: e.currentTarget })}
                        >
                          <span style={{ textOverflow: 'ellipsis', overflow: 'hidden' }}>
                            {groupLabel(group, user.group)}
                          </span>
                          <Icon name="down" />
                        </button>
                        <button
                          className="plain kTokens"
                          title={usage ? `${count(tokens)} Token，查看概览` : '查看概览'}
                          onClick={go}
                        >
                          {usage ? short(tokens) : '—'}
                        </button>
                        <button
                          className="plain kRequests"
                          title={usage ? `${count(requests)} 次请求，查看概览` : '查看概览'}
                          onClick={go}
                        >
                          {usage ? count(requests) : '—'}
                        </button>
                        <div className="kLast">
                          <LastUsed {...token} />
                        </div>
                        <button
                          className="plain kToggle"
                          role="switch"
                          aria-checked={enabled}
                          aria-label={`${enabled ? '禁用' : '启用'} ${name}`}
                          title={`${state} · 点击${enabled ? '禁用' : '启用'}`}
                          disabled={disabled}
                          onClick={() => save({ kind: 'toggle', key: token })}
                        >
                          <i />
                        </button>
                        <button
                          className="plain kDelete"
                          aria-label={`删除 ${name}`}
                          title="删除密钥"
                          disabled={disabled}
                          onClick={() => show({ kind: 'delete', token })}
                        >
                          <Icon name="kDelete" />
                        </button>
                        <button className="plain blue kNext" onClick={jumpGuide}>
                          <Icon name="book" /> 查看这把密钥的接入教程 <Icon name="arrow" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </>
            ) : (
              !query.isError && (
                <div className="kNone">
                  <Icon name="key" />
                  <b>{filtered ? '没有匹配的密钥' : '还没有密钥'}</b>
                  {filtered ? (
                    <button className="plain blue" onClick={clear}>
                      清除筛选
                    </button>
                  ) : (
                    <button className="primary" onClick={create}>
                      创建第一把密钥
                    </button>
                  )}
                </div>
              )
            )}
            {query.data && (
              <div className="between pager">
                <div className="dockStart">
                  <small className="dockCount" aria-live="polite">
                    共 {count(rows.length)} 把
                  </small>
                  {filtered && (
                    <div className="filters" role="group" aria-label="密钥筛选">
                      {selection.search.trim() &&
                        chip(selection.search.trim(), 'kSearch', () => filter({ search: '' }))}
                      {!!selection.status &&
                        chip(statuses[selection.status], 'key', () => filter({ status: 0 }))}
                      {selection.search.trim() && !!selection.status && (
                        <button className="plain blue" onClick={clear}>
                          清空筛选
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="row pageNav">
                  <button disabled={!page} onClick={() => turn(page - 1)}>
                    上一页
                  </button>
                  <small>
                    {page + 1} / {pages}
                  </small>
                  <button disabled={page + 1 === pages} onClick={() => turn(page + 1)}>
                    下一页
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
        <Guide
          {...{ user, config, now, navigate, create }}
          token={current}
          clear={() => choose(undefined)}
          analyze={() => navigate('usage', { ...timestamps, tokenId: current?.id })}
        />
      </div>
      {menu && (
        <QuickGroup
          {...menu}
          {...{ user, groups }}
          close={() => open(undefined)}
          choose={(g) => switchGroup(menu.token, g)}
        />
      )}
      {panel?.kind === 'editor' && (
        <Editor
          {...dialog}
          {...{ keys, groups, user, now }}
          token={panel.token}
          save={(draft) =>
            save(panel.token ? { kind: 'edit', key: panel.token, draft } : { kind: 'create', draft })
          }
        />
      )}
      {panel?.kind === 'delete' && (
        <Dialog {...dialog} title="删除密钥？">
          <p style={{ overflowWrap: 'anywhere' }}>
            删除「{panel.token.name}」后，使用它的工具将无法继续调用。历史用量仍然保留。
          </p>
          <div className="row kEnd">
            <button disabled={busy} onClick={close}>
              取消
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => save({ kind: 'delete', key: panel.token })}
            >
              确认删除
            </button>
          </div>
        </Dialog>
      )}
      {panel?.kind === 'switch' && (
        <Dialog {...dialog} title="切换分组？">
          <p style={{ overflowWrap: 'anywhere' }}>
            将「{panel.token.name}」切换到 {panel.draft.group} 将清空自动组列表及跨组重试设置。
          </p>
          <div className="row kEnd">
            <button disabled={busy} onClick={close}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => save({ kind: 'edit', key: panel.token, draft: panel.draft })}
            >
              确认切换
            </button>
          </div>
        </Dialog>
      )}
      {panel?.kind === 'created' && (
        <Dialog {...dialog} title="密钥已创建">
          <p style={{ overflowWrap: 'anywhere' }}>
            {panel.token.name} · {groupLabel(panel.token.group, user.group)}
          </p>
          <code>•••• {panel.token.tail || '••••'}</code>
          <button className="primary" disabled={busy} onClick={() => copy(panel.token)}>
            <Icon name="copy" />
            复制密钥
          </button>
        </Dialog>
      )}
    </>
  )
}
