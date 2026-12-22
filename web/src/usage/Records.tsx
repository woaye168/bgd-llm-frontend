import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { dateTime, Icon } from '../shared'
import { grade, num, PAGE, rateLabel, seconds, short, speed, type Log, type Money } from './domain'
import { animate, Copy, Datum, Dialog, Sort } from './ui'
import type { LogOrder } from './source'

const levels = {
  cache: [
    [
      '白给',
      '0%',
      '这次没有复用缓存。新对话、改动开头的提示词或工具、缓存过期，都可能是原因。同一个任务尽量接着聊，别每次都重发项目背景。',
    ],
    [
      '摸鱼',
      '大于 0% 且低于 40%',
      '只有一小段输入复用了缓存。检查一下对话开头：时间戳、常变的文件内容或工具顺序，都可能让后面的内容无法复用。',
    ],
    [
      '还行',
      '40% 至不足 70%',
      '已经复用了不少上下文。可以把固定的项目说明、工具定义放在前面，把这次才需要的内容放在后面。',
    ],
    [
      '很省',
      '70% 至不足 90%',
      '大部分输入命中了缓存，复用得不错。继续在同一个对话里提问，尽量保持开头的提示词和工具配置不变。',
    ],
    [
      '超省',
      '90% 及以上',
      '几乎所有输入都命中了缓存。连续处理同一个任务时，沿用已有上下文就好，不必为了命中率重复发送额外内容。',
    ],
  ],
  first: [
    [
      '闪电',
      '< 2.5 秒',
      '几乎不用等，适合补全代码、改写一句话这类即时任务。现在的配置就很好，不必为了更快再发一次。',
    ],
    [
      '很快',
      '2.5 秒至不足 4 秒',
      '响应很快。连续追问时保留相关上下文，把新问题放在末尾，避免重复粘贴相同的背景。',
    ],
    [
      '正常',
      '4 秒至不足 8 秒',
      '等待时间在正常范围。如果只是问一个小问题，可以只附相关代码或报错片段，不必带上整个项目。',
    ],
    [
      '偏慢',
      '8 秒至不足 15 秒',
      '先看本次推理强度和上下文长度。简单任务可以降低推理强度，或精简附件；复杂任务可以保留当前设置。',
    ],
    [
      '树懒',
      '≥ 15 秒',
      '先别连续重试，以免重复消耗额度。查看同一模型最近几次的首字时间；如果持续偏慢，去模型页检查服务状态，或换用支持相同接口的模型。',
    ],
  ],
}
type Kind = 'cache' | 'first' | 'cost'
const level = (kind: Kind, r: Log) =>
  kind === 'cache' ? grade(r.rate) : kind === 'first' ? speed(r.first) : 0
const tone = (kind: Kind, n: number) => (kind === 'cache' ? n : 4 - n)
const mode = (r: Log) => (r.stream === null ? '未记录' : r.stream ? '流式' : '非流式')
const duration = (r: Log) => (r.duration === null ? '—' : r.duration.toFixed(2) + ' s')

function Status({ row, tag = false }: { row: Log; tag?: boolean }) {
  const cls = row.state.tone === 'goodEnd' ? (tag ? 'ok' : 'success') : row.state.tone
  return (
    <span className={(tag ? 'tag ' : '') + cls}>
      {cls !== 'muted' && <i className="dot" />}
      {row.state.label}
    </span>
  )
}
function CopyField({ label, value }: { label: string; value: string }) {
  return value ? (
    <span className="requestID">
      <code>{value}</code>
      <Copy value={value} label={label} />
    </span>
  ) : (
    <>未记录</>
  )
}
function Detail({ row: r, money, close }: { row: Log; money: Money; close: () => void }) {
  const billing = r.mode === 'tiered_expr' ? '阶梯计费' : r.mode || ''
  const unit = r.unit === 'token' ? '按 Token' : r.unit
  return (
    <Dialog title="请求详情" className="drawer" close={close}>
      <div className="between reqTop">
        <div>
          <div className="reqModel">{r.model || '未记录'}</div>
          <div className="reqTime">{dateTime(r.time)}</div>
        </div>
        <Status row={r} tag />
      </div>
      <section className="routeBox">
        <div className="between">
          <span className="reqTitle">请求接口</span>
          <span className={'tag' + (!r.converted && r.chain.length ? ' ok' : '')}>
            {!r.chain.length ? '未记录' : r.converted ? '转换格式' : '原生格式'}
          </span>
        </div>
        <div className="pathLine">
          <CopyField value={r.path} label="接口路径" />
        </div>
        <small>{r.converted ? '请求格式 → 转发格式' : '请求格式'}</small>
        <div className="chain">
          {r.chain.length ? (
            r.chain.map((s, i) => (
              <Fragment key={i}>
                {i !== 0 && <Icon name="arrow" />}
                <span>{s}</span>
              </Fragment>
            ))
          ) : (
            <small>未记录</small>
          )}
        </div>
      </section>
      <div className="row reqPerf">
        <span>
          <small>总耗时</small>
          <strong>{duration(r)}</strong>
        </span>
        {r.first !== null && (
          <span>
            <small>首字延迟</small>
            <strong>
              {seconds(r.first)} 秒 · {levels.first[speed(r.first)][0]}
            </strong>
          </span>
        )}
        <span>
          <small>响应方式</small>
          <strong>{mode(r)}</strong>
        </span>
      </div>
      <section className="reqSection">
        <Datum label="推理强度">{r.effort || '—'}</Datum>
        {r.stream && (
          <Datum label="流结束原因">
            <span className={r.state.tone}>{r.state.detail}</span>
          </Datum>
        )}
      </section>
      <section className="reqSection">
        <div className="reqTitle">用量与缓存</div>
        <div className="facts">
          <div className="fact">
            <small>总 Token</small>
            <strong>{r.tokens === null ? '—' : short(r.tokens)}</strong>
          </div>
          <div className="fact">
            <small>缓存命中率</small>
            <strong>{rateLabel(r.rate)}</strong>
          </div>
        </div>
        <Datum label="精确用量">{r.tokens === null ? '—' : num(r.tokens) + ' Token'}</Datum>
        <Datum label="命中缓存">{r.hits === null ? '—' : num(r.hits) + ' Token'}</Datum>
      </section>
      <section className="reqSection">
        <div className="reqTitle">计费</div>
        <Datum label="额度消耗">{money(r.quota, 4)}</Datum>
        <Datum label="额度来源">{r.billing.name}</Datum>
        <Datum label="计费方式">{[billing, unit].filter(Boolean).join(' · ') || '未记录'}</Datum>
        {r.tier && <Datum label="计费档位">{r.tier}</Datum>}
      </section>
      <section className="reqSection">
        <div className="reqTitle">请求信息</div>
        <Datum label="密钥名称">{r.tokenName || '—'}</Datum>
        <Datum label="密钥分组">{r.group || '—'}</Datum>
        <Datum label="请求 ID">
          <CopyField value={r.requestId} label="请求 ID" />
        </Datum>
      </section>
    </Dialog>
  )
}

type Anchor = { button: HTMLButtonElement; row: Log; kind: Kind; pinned: boolean }
function Insight({
  anchor,
  close,
  hold,
  leave,
  money,
}: {
  anchor: Anchor
  close: () => void
  hold: () => void
  leave: () => void
  money: Money
}) {
  const ref = useRef<HTMLElement>(null)
  const { button, row: r, kind } = anchor
  const n = level(kind, r),
    color = tone(kind, n),
    cache = kind === 'cache'
  const x = (
    <button className="plain" aria-label="关闭说明" onClick={close}>
      <Icon name="x" />
    </button>
  )
  useLayoutEffect(() => {
    const el = ref.current!,
      a = (button.closest('.cacheStat') ?? button).getBoundingClientRect(),
      w = el.offsetWidth,
      h = el.offsetHeight
    let left = a.right - w + 16,
      top = innerHeight - a.bottom >= h + 22 ? a.bottom + 10 : a.top - h - 10
    if (top < 12) {
      left =
        a.left >= w + 22
          ? a.left - w - 10
          : a.right + w + 22 <= innerWidth
            ? a.right + 10
            : (innerWidth - w) / 2
      top = a.top + (a.height - h) / 2
    }
    el.style.left = Math.round(Math.max(12, Math.min(innerWidth - w - 12, left))) + 'px'
    el.style.top = Math.round(Math.max(12, Math.min(innerHeight - h - 12, top))) + 'px'
    animate(
      el,
      [
        { transform: 'translateY(4px) scale(.99)', opacity: 0.7 },
        { transform: 'none', opacity: 1 },
      ],
      165,
    )
  }, [button])
  return (
    <aside
      id="insight"
      role="region"
      aria-label="指标说明"
      ref={ref}
      className={`cacheDialog g${color}${kind === 'cost' ? ' costInfo' : ''}`}
      onPointerEnter={hold}
      onPointerLeave={leave}
      onFocus={hold}
      onBlur={leave}
    >
      {kind === 'cost' ? (
        <>
          <div className="between">
            <h2>额度来源</h2>
            {x}
          </div>
          <div className="stack">
            <div className="sourceBox">
              <div className="row">
                <Icon name={r.billing.icon} />
                <b>{r.billing.label}</b>
              </div>
              {r.billing.name !== r.billing.label && <strong>{r.billing.name}</strong>}
              <span className="chargeTotal">{money(r.quota, 4)}</span>
            </div>
            <Datum label="密钥分组">{r.group || '—'}</Datum>
            <Datum label="密钥名称">{r.tokenName || '—'}</Datum>
            {r.quota === 0 && <small>这里显示的是成员额度，工作室的上游成本另计。</small>}
          </div>
        </>
      ) : (
        <>
          <div className="between">
            <h2>
              {cache ? '缓存命中 ' + rateLabel(r.rate, 1) : '首字 ' + seconds(r.first!) + ' 秒'} ·{' '}
              <span className={`grade g${color}`}>{levels[kind][n][0]}</span>
            </h2>
            {x}
          </div>
          <div className="stack">
            {cache ? (
              <div className="cacheNote">{levels[kind][n][2]}</div>
            ) : (
              <>
                <div className="speedMeaning">从发出请求到收到第一个字的时间。</div>
                <div className="latencyTip">{levels[kind][n][2]}</div>
              </>
            )}
            <div className="levels">
              {(cache ? [4, 3, 2, 1, 0] : [0, 1, 2, 3, 4]).map((i) => (
                <div key={i} className={'between' + (i === n ? ' here' : '')}>
                  <span className={`grade g${tone(kind, i)}`}>{levels[kind][i][0]}</span>
                  <span>{levels[kind][i][1]}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </aside>
  )
}

function useInsight(rows: Log[] | undefined, money: Money) {
  const [anchor, set] = useState<Anchor | null>(null)
  const idle = useRef(0),
    timer = useRef(0)
  const hold = () => clearTimeout(timer.current)
  const close = () => {
    hold()
    set(null)
  }
  const leave = () => {
    hold()
    timer.current = window.setTimeout(() => set((a) => (a?.pinned ? a : null)), 110)
  }
  useLayoutEffect(() => {
    close()
    const outside = (e: PointerEvent) => {
      if (!(e.target as Element).closest('#insight,[data-kind]')) close()
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    const scroll = (e: Event) => {
      if (e.target !== document.getElementById('insight')) {
        idle.current = performance.now() + 155
        close()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', esc)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', close)
    return () => {
      hold()
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', esc)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', close)
    }
  }, [rows])
  function cell(row: Log, kind: Kind) {
    const n = level(kind, row),
      cache = kind === 'cache'
    if (n < 0)
      return (
        <span
          className="missingRate"
          title={cache ? '未上报缓存数据' : row.stream === false ? '非流式请求' : '未上报首字延迟'}
        >
          —
        </span>
      )
    const value =
      kind === 'cost'
        ? money(row.quota, 4)
        : cache
          ? rateLabel(row.rate, 1)
          : seconds(row.first!) + ' s'
    const title =
      kind === 'cost'
        ? '额度消耗 ' + value + '，查看额度来源'
        : `${cache ? '缓存命中' : '首字延迟'} ${value}，${levels[kind][n][0]}`
    function show(button: HTMLButtonElement, pointer?: string) {
      if (pointer && (pointer === 'touch' || idle.current > performance.now())) return
      hold()
      if (!anchor?.pinned && anchor?.button !== button) set({ button, row, kind, pinned: false })
    }
    const btn = (
      <button
        data-kind={kind}
        className={kind === 'cost' ? 'charge' : `grade g${tone(kind, n)}`}
        aria-label={title}
        aria-controls="insight"
        aria-expanded={anchor?.kind === kind && anchor.row === row}
        onPointerEnter={(e) => show(e.currentTarget, e.pointerType)}
        onPointerMove={(e) => {
          if (e.movementX || e.movementY) show(e.currentTarget, e.pointerType)
        }}
        onPointerLeave={leave}
        onBlur={leave}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget)
        }}
        onClick={(e) => {
          e.stopPropagation()
          hold()
          const button = e.currentTarget
          set((a) => (a?.pinned && a.button === button ? null : { button, row, kind, pinned: true }))
        }}
      >
        {kind === 'cost' ? (
          <>
            {value}
            <Icon name="down" />
          </>
        ) : (
          levels[kind][n][0]
        )}
      </button>
    )
    return kind === 'cost' ? (
      btn
    ) : (
      <span className="cacheStat">
        <span>{value}</span>
        {btn}
      </span>
    )
  }
  return {
    cell,
    close,
    panel: anchor ? (
      <Insight anchor={anchor} close={close} leave={leave} hold={hold} money={money} />
    ) : null,
  }
}

const heads = [
  ['time', '时间', 'time'],
  ['key', '密钥'],
  ['group', '密钥分组'],
  ['model', '模型'],
  ['endpoint', 'API 端点'],
  ['effort', '推理强度'],
  ['type', '类型'],
  ['tokens', 'Token', 'tokens'],
  ['cache', '缓存命中', 'rate'],
  ['cost', '额度消耗', 'quota'],
  ['first', '首字延迟', 'first'],
  ['duration', '耗时', 'duration'],
  ['status', '状态'],
] as const
type Props = {
  rows?: Log[]
  total: number | null
  order: LogOrder
  change: (order: LogOrder) => void
  canSort: boolean
  page: number
  go: (p: number) => void
  pick: (id: string | number) => void
  chips: ReactNode
  money: Money
  loading: boolean
  error: string
  retry: () => void
}
export function Records({
  rows,
  total,
  order,
  change,
  canSort,
  page,
  go,
  pick,
  chips,
  money,
  loading,
  error,
  retry,
}: Props) {
  const [detail, setDetail] = useState<Log | null>(null)
  const insight = useInsight(rows, money)
  const ref = useRef<HTMLElement>(null),
    body = useRef<HTMLTableSectionElement>(null)
  const pages = Math.max(1, Math.ceil((total ?? 0) / PAGE))
  useLayoutEffect(() => {
    animate(body.current, [
      { opacity: 0.55, transform: 'translateY(4px)' },
      { opacity: 1, transform: 'none' },
    ])
  }, [rows])
  const move = (p: number) => {
    const top =
      ref.current!.getBoundingClientRect().top -
      (document.querySelector('header')?.offsetHeight ?? 0) -
      (document.getElementById('toolbar')?.offsetHeight ?? 0) -
      18
    go(p)
    window.scrollBy({ top, behavior: 'instant' })
  }
  return (
    <section className="card log" id="logs" ref={ref}>
      <div className="between">
        <h2>
          使用记录 <small>{total === null ? '—' : num(total)} 条</small>
        </h2>
      </div>
      <div id="records">
        <div className="scroll">
          <table className="history">
            <thead>
              <tr>
                {heads.map(([cls, label, field]) => (
                  <th key={cls} className={cls}>
                    {field ? (
                      <Sort
                        field={field}
                        label={label}
                        order={order}
                        disabled={!canSort}
                        onChange={change}
                      />
                    ) : (
                      label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody ref={body}>
              {rows?.map((r, i) => {
                const time = dateTime(r.time),
                  show = () => {
                    insight.close()
                    setDetail(r)
                  }
                const cells = [
                  <time>
                    {time.slice(0, 10)} <span>{time.slice(11)}</span>
                  </time>,
                  <>
                    <button
                      className="inText"
                      disabled={!r.tokenId}
                      title={r.tokenName}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (r.tokenId) pick(r.tokenId)
                      }}
                    >
                      {r.tokenName || (r.tokenId ? '密钥 #' + r.tokenId : '—')}
                    </button>
                    <small className="sub group">{r.group || '—'}</small>
                  </>,
                  r.group || '—',
                  <>
                    <button
                      className="inText"
                      disabled={!r.model}
                      title={r.model}
                      onClick={(e) => {
                        e.stopPropagation()
                        pick(r.model)
                      }}
                    >
                      {r.model || '—'}
                    </button>
                    <small className="sub endpoint">{r.path || '—'}</small>
                  </>,
                  <code>{r.path || '—'}</code>,
                  <code className="effortText">{r.effort || '—'}</code>,
                  mode(r),
                  <b title={r.tokens === null ? '' : num(r.tokens)}>
                    {r.tokens === null ? '—' : short(r.tokens)}
                  </b>,
                  insight.cell(r, 'cache'),
                  insight.cell(r, 'cost'),
                  insight.cell(r, 'first'),
                  duration(r),
                  <Status row={r} />,
                ]
                return (
                  <tr
                    className="click"
                    key={`${r.requestId}:${i}`}
                    tabIndex={0}
                    onClick={show}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && e.key === 'Enter') show()
                    }}
                  >
                    {heads.map(([cls, label], k) => (
                      <td key={cls} className={cls} data-label={label}>
                        {cells[k]}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {(!rows?.length || error) && (
          <div className="empty" role="status">
            {loading ? '加载中…' : error || '没有匹配记录'}
            {error.includes('失败') && (
              <button className="plain" onClick={retry}>
                重试
              </button>
            )}
          </div>
        )}
        <div className="between pager">
          <div className="dockStart">
            <small className="dockCount" aria-live="polite">
              共 {total === null ? '—' : num(total)} 条
            </small>
            {chips}
          </div>
          <div className="row pageNav">
            <button disabled={!page || loading} onClick={() => move(page - 1)}>
              上一页
            </button>
            <small>
              {page + 1} / {pages}
            </small>
            <button disabled={page + 1 >= pages || loading} onClick={() => move(page + 1)}>
              下一页
            </button>
          </div>
        </div>
      </div>
      {insight.panel}
      {detail && <Detail row={detail} money={money} close={() => setDetail(null)} />}
    </section>
  )
}
