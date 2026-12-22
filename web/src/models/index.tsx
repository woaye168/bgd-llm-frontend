import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import Calendar from '../calendar'
import { api, DAY, dateTime, dayStart, Icon, request, type PageProps } from '../shared'
import { getKeys } from '../keys/service'
import { modelScope, permittedModels, stateOf, type KeyMeta } from '../keys/domain'
import {
  batchSize,
  catalog,
  preset,
  protocolList,
  summarize,
  windows,
  type Metric,
  type Model,
  type Pricing,
  type TeamMember,
} from './domain'
import { copy, Drawer, Emblem, Face, motion, tone } from './visuals'
import { Health } from './Health'
import { Ranks } from './Ranks'
import './models.css'

interface Window {
  start: number
  end: number
}
const dayLabel = (time: number) => dateTime(time).slice(5, 10).replace('-', '/')
const rangeLabel = ({ start, end }: Window) =>
  dayLabel(start) + (dayStart(end) === start ? '' : ` – ${dayLabel(end)}`)
type UsageDay = { time: number; requests: number; tokens: number }

function useAvailableKeys(
  user: PageProps['user'],
  now: number,
  tokenId: number | undefined,
  inDrawer: boolean,
) {
  const keys = useQuery({
    queryKey: ['keys', user.id, 'list'],
    queryFn: ({ signal }) => getKeys(user.id, signal),
    enabled: inDrawer || !!tokenId,
    staleTime: 0,
  })
  const selected = keys.data?.find((k) => k.id === tokenId)
  const active = (keys.data ?? []).filter(
    (key) => stateOf(key, now) === '已启用' && (inDrawer || key.id === tokenId),
  )
  const scope = (key: KeyMeta) => modelScope(key.group, user.group, key)
  const groups = [...new Set(active.flatMap(scope))]
  const queries = useQueries({
    queries: groups.map((group) => ({
      queryKey: ['keys', user.id, 'models', [group]],
      staleTime: 60_000,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const rows = await api<string[]>(`/api/user/models?group=${encodeURIComponent(group)}`, {
          signal,
        })
        if (!Array.isArray(rows)) throw new Error('分组模型不可用')
        return [rows]
      },
    })),
  })
  const byGroup = new Map(groups.map((g, i) => [g, queries[i]]))
  const access = new Map(
    active.map((key) => [
      key.id,
      new Set(
        permittedModels(
          scope(key).map((g) => byGroup.get(g)?.data?.[0] ?? []),
          key,
        ),
      ),
    ]),
  )
  const error = keys.isError || queries.some((item) => item.isError)
  const pending = keys.isPending || queries.some((item) => item.isPending)
  const scoped = tokenId !== undefined ? access.get(tokenId) : undefined
  return {
    selected,
    scoped,
    active,
    access,
    error,
    pending,
    message: !tokenId
      ? ''
      : keys.isError
        ? '密钥列表暂不可用'
        : keys.isPending
          ? '正在核对密钥…'
          : !selected || !scoped
            ? '该密钥已不可用'
            : scope(selected).some((g) => byGroup.get(g)?.isError)
              ? '密钥分组暂不可用'
              : scope(selected).some((g) => byGroup.get(g)?.isPending)
                ? '正在核对权限…'
                : '',
  }
}

function ModelDetails({
  model,
  tokenId,
  label,
  range,
  navigate,
  keys,
  close,
}: {
  model: Model
  tokenId?: number
  label: string
  range: Window
  navigate: PageProps['navigate']
  keys: ReturnType<typeof useAvailableKeys>
  close: () => void
}) {
  const eligible = keys.active.filter((k) => keys.access.get(k.id)?.has(model.name))
  return (
    <Drawer
      onClose={close}
      title={
        <>
          <Emblem model={model} />
          {model.name}
        </>
      }
    >
      <div className="mSettings">
        <h3>模型说明</h3>
        <p>{model.source || '暂无说明'}</p>
      </div>
      <button onClick={() => void copy(model.name, close)}>
        <Icon name="copy" /> 复制模型名
      </button>
      <h3>支持的接口</h3>
      <div className="mEndpoints">
        {model.protocols.length ? (
          model.protocols.map((protocol) =>
            protocol.path ? (
              <button
                className="plain"
                key={protocol.type}
                title={`复制 ${protocol.label} 路径`}
                onClick={() => void copy(protocol.path!, close)}
              >
                <code>{protocol.path}</code>
                <Icon name="copy" />
              </button>
            ) : (
              <span key={protocol.type}>{protocol.label} · 路径未配置</span>
            ),
          )
        ) : (
          <small>暂无接口信息</small>
        )}
      </div>
      <h3>可用密钥</h3>
      <div className="row wrap">
        {keys.error ? (
          <small>暂时无法核对可用密钥</small>
        ) : keys.pending ? (
          <small>正在核对密钥…</small>
        ) : (
          <>
            {eligible.slice(0, 8).map((k) => (
              <span className="tag" key={k.id}>
                {k.name}
              </span>
            ))}
            {(eligible.length > 8 || !eligible.length) && (
              <button className="plain blue" onClick={() => navigate('keys')}>
                {eligible.length ? `另有 ${eligible.length - 8} 把` : '尚无可用密钥，去创建'} →
              </button>
            )}
          </>
        )}
      </div>
      <button
        className="primary"
        onClick={() => navigate('usage', { model: model.name, tokenId, ...range })}
      >
        查看我的用量 · {label} <Icon name="arrow" />
      </button>
    </Drawer>
  )
}

function jump(id: string) {
  document
    .getElementById(id)
    ?.scrollIntoView({ block: 'start', behavior: motion() ? 'smooth' : 'instant' })
}

export default function Models({ user, now, filters, navigate }: PageProps) {
  const today = dayStart(now)
  const [custom, setCustom] = useState<Window | undefined>(() =>
    filters.start && filters.end
      ? { start: dayStart(filters.start), end: Math.min(now, dayStart(filters.end) + DAY - 1) }
      : undefined,
  )
  const [period, setPeriod] = useState(custom ? 4 : 0)
  const range = period === 4 && custom ? custom : preset(period, now)
  const label = period === 4 ? rangeLabel(range) : windows[period]
  const [calendar, openCalendar] = useState(false)
  const [tokenId, setToken] = useState(filters.tokenId)
  const [protocol, setProtocol] = useState('')
  const [size, setSize] = useState(() => batchSize(innerWidth))
  const [page, setPage] = useState(0),
    [expanded, expand] = useState(false)
  const [focus, setFocus] = useState(''),
    [detail, openDetail] = useState('')
  const [metric, setMetric] = useState<Metric>('requests')
  const catalogRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const resize = () => setSize(batchSize(innerWidth))
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  const directory = useQuery({
    queryKey: ['models', user.id, user.group, 'directory'],
    staleTime: 120_000,
    queryFn: async ({ signal }) => {
      const [pricing, allowed] = await Promise.all([
        request<Pricing>('/api/pricing', { signal }),
        api<string[]>('/api/user/models', { signal }),
      ])
      if (!Array.isArray(pricing.data) || !Array.isArray(allowed)) throw new Error('模型目录暂不可用')
      return catalog(pricing, allowed)
    },
  })
  const keys = useAvailableKeys(user, now, tokenId, !!detail)
  const { start, end } = range
  const team = useQuery({
    queryKey: ['models', user.id, user.group, 'team', start, dayStart(end)],
    queryFn: async ({ signal }) => {
      const data = await api<{ members: TeamMember[] }>(
        `/bgd-api/team?start=${start}&end=${dayStart(end) + DAY - 1}`,
        { signal },
      )
      if (!Array.isArray(data?.members)) throw new Error('团队统计暂不可用')
      return data.members
    },
    refetchInterval: dayStart(end) === today ? 60_000 : false,
  })
  const days = useQuery({
    queryKey: ['models', user.id, user.group, 'calendar', today],
    enabled: calendar,
    queryFn: ({ signal }) =>
      api<{ days: UsageDay[] }>(`/bgd-api/calendar?start=${today - 364 * DAY}&end=${today + DAY - 1}`, {
        signal,
      }),
  })
  const models = directory.isError ? [] : (directory.data ?? [])
  const summary = useMemo(
    () => summarize(models, team.isError ? [] : (team.data ?? [])),
    [models, team.data, team.isError],
  )
  const selected = models.find((model) => model.name === detail)
  const options = protocolList(models)
  const visible = models.filter(
    (model) =>
      (!protocol || model.protocols.some((p) => p.type === protocol)) &&
      (!tokenId || keys.scoped?.has(model.name)),
  )
  const many = visible.length > size,
    all = expanded && many
  const index = Math.min(page, Math.max(0, Math.ceil(visible.length / size) - 1))
  const first = index * size,
    shown = all ? visible : visible.slice(first, first + size)
  const active = summary.entries.has(focus) ? focus : ''
  const loading = team.isPending || directory.isPending,
    failed = team.isError || directory.isError
  const teamNotice = failed ? (
    <>
      团队用量暂不可用{' '}
      <button
        className="plain blue"
        onClick={() => {
          void team.refetch()
          if (directory.isError) void directory.refetch()
        }}
      >
        重试
      </button>
    </>
  ) : loading ? (
    '正在读取排行…'
  ) : undefined
  const reset = () => {
    setToken(undefined)
    setProtocol('')
    setPage(0)
    expand(false)
  }
  function select(name: string) {
    if (active === name) {
      setFocus('')
      return
    }
    setFocus(name)
    const idx = visible.findIndex((item) => item.name === name)
    if (idx >= 0 && !all) setPage(Math.floor(idx / size))
    requestAnimationFrame(() => {
      const board = document.getElementById('memberRank')
      if (board && board.getBoundingClientRect().top > innerHeight * 0.63) jump('memberRank')
    })
  }
  useLayoutEffect(() => {
    if (motion())
      catalogRef.current?.animate(
        [
          { opacity: 0.7, transform: 'translateY(3px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 175, easing: 'ease-out' },
      )
  }, [protocol, index, all, tokenId, period])

  return (
    <>
      <div className="between mControls" id="mControls">
        <div className="row wrap mApi">
          <div className="segments" role="group" aria-label="支持的接口">
            {[{ type: '', label: '全部接口' }, ...options].map((p) => (
              <button
                key={p.type}
                aria-pressed={p.type === protocol}
                onClick={() => {
                  setProtocol(p.type)
                  setPage(0)
                  expand(false)
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
          {tokenId !== undefined && (
            <button className="clear" onClick={reset} aria-label="取消密钥筛选">
              <Icon name="key" />
              {keys.selected?.name || '密钥筛选'}
              <Icon name="x" />
            </button>
          )}
        </div>
        <button className="plain mJump" onClick={() => jump('mTeam')}>
          用量排行 <Icon name="down" />
        </button>
        <div className="segments" role="group" aria-label="用量时段">
          {windows.map((text, i) => (
            <button
              key={text}
              aria-pressed={period === i}
              onClick={() => (i === 4 ? openCalendar(true) : setPeriod(i))}
            >
              {i === 4 && <Icon name="calendar" />}
              {i === 4 && period === 4 ? label : text}
            </button>
          ))}
        </div>
      </div>
      <div id="pageModels" hidden={!many || !!keys.message}>
        {many && (
          <div className="row">
            {all ? (
              `全部 ${visible.length} 个模型`
            ) : (
              <>
                <button
                  className="plain"
                  aria-label="上一组模型"
                  disabled={index === 0}
                  onClick={() => setPage(index - 1)}
                >
                  <Icon name="back" />
                </button>
                {first + 1} – {Math.min(first + size, visible.length)} / {visible.length}
                <button
                  className="plain"
                  aria-label="下一组模型"
                  disabled={first + size >= visible.length}
                  onClick={() => setPage(index + 1)}
                >
                  <Icon name="arrow" />
                </button>
              </>
            )}
            <button className="plain blue" aria-expanded={all} onClick={() => expand(!all)}>
              {all ? '收起' : '展开全部'} <Icon name="down" />
            </button>
          </div>
        )}
      </div>
      <section
        ref={catalogRef}
        className={`mCatalog${!many && shown.length < 3 ? ' mFew' : ''}`}
        id="mCatalog"
        aria-label="模型列表"
        style={{ '--cards': many ? size : Math.max(1, shown.length) } as CSSProperties}
      >
        {directory.isError ? (
          <div className="card mEmpty">
            模型目录暂不可用。
            <button className="plain blue" onClick={() => void directory.refetch()}>
              重试
            </button>
          </div>
        ) : directory.isPending ? (
          <div className="card mEmpty">正在加载模型…</div>
        ) : !shown.length || keys.message ? (
          <div className="card mEmpty">
            {keys.message || '没有符合条件的模型。'}
            {(tokenId || protocol) && (
              <button className="plain blue" onClick={reset}>
                重置筛选
              </button>
            )}
          </div>
        ) : (
          shown.map((model) => {
            const { name, task, spec } = model
            const people = [...summary.entries.get(name)!.users].sort(
              (a, b) => b.cells.get(name)![metric] - a.cells.get(name)![metric],
            )
            return (
              <article key={name} className="card mCard" data-card={name} style={tone(model)}>
                <div className="mIntro">
                  <div className="row">
                    <Emblem model={model} />
                    <div>
                      <button
                        className="plain mName"
                        title="复制模型名"
                        onClick={() => void copy(name)}
                      >
                        <span>{name}</span>
                        <Icon name="copy" />
                      </button>
                      <span className="mTask" title={task}>
                        {task}
                      </span>
                    </div>
                  </div>
                  <div className="mSpec" title={spec}>
                    {spec}
                  </div>
                  <div className="mProtocols">
                    {model.protocols.map((p) => (
                      <span key={p.type} title={p.path}>
                        {p.label}
                      </span>
                    ))}
                  </div>
                </div>
                <Health userId={user.id} name={name} now={now} />
                <div className="mFoot">
                  <button
                    className="plain mPeers"
                    data-peers={name}
                    aria-label={
                      failed || loading
                        ? '成员用量暂不可用'
                        : `查看使用 ${name} 的 ${people.length} 位同事`
                    }
                    disabled={failed || loading}
                    aria-pressed={active === name}
                    onClick={() => select(name)}
                  >
                    <span className="mFaces">
                      {people.slice(0, 3).map((person) => (
                        <Face person={person} key={person.id} />
                      ))}
                    </span>
                    {failed ? '暂无数据' : loading ? '读取中…' : `${people.length} 人在用`}
                  </button>
                  <button
                    className="plain mMore"
                    title="查看详情"
                    aria-label={`查看 ${name} 详情`}
                    onClick={() => openDetail(name)}
                  >
                    <Icon name="arrow" />
                  </button>
                </div>
              </article>
            )
          })
        )}
      </section>
      <Ranks
        summary={summary}
        label={label}
        focus={active}
        onFocus={select}
        metric={metric}
        onMetric={setMetric}
        notice={teamNotice}
      />
      {selected && (
        <ModelDetails
          model={selected}
          keys={keys}
          label={label}
          tokenId={tokenId}
          range={range}
          navigate={navigate}
          close={() => openDetail('')}
        />
      )}
      {calendar && (
        <Calendar
          start={start}
          end={end}
          now={now}
          minutes={false}
          days={days.isError ? [] : (days.data?.days ?? [])}
          loading={days.isPending}
          error={days.isError ? '团队日历暂不可用' : undefined}
          onApply={(a, b) => {
            setCustom({ start: a, end: b })
            setPeriod(4)
            openCalendar(false)
          }}
          onClose={() => openCalendar(false)}
        />
      )}
    </>
  )
}
