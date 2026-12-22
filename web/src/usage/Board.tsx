import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../shared'
import { num, orderRows, rateHint, rateLabel, short, type Ranked } from './domain'
import { animate, Copy, Sort, useHoverPanel, vars, type Ordering } from './ui'

const colors = ['#635bfa', '#12b99a', '#4088ec', '#f3a249', '#b96bdb', '#d67948']
const columns = [
  ['tokens', 'Token'],
  ['requests', '请求次数'],
  ['rate', '命中率'],
] as const
type Props = {
  kind: 'm' | 'k'
  rows: Ranked[] | undefined
  active?: string | number
  pick: (id?: string | number) => void
  loading: boolean
  error: boolean
}
export default function Board({ kind, rows, active, pick, loading, error }: Props) {
  const ref = useRef<HTMLDivElement>(null),
    list = useRef<HTMLDivElement>(null)
  const { box, open, close } = useHoverPanel(ref)
  const [order, sort] = useState<Ordering<'tokens' | 'requests' | 'rate'>>({ field: 'tokens', dir: -1 })
  const [search, setSearch] = useState('')
  const [fold, setFold] = useState(175)
  const previous = useRef(new Map<string, number>())
  const canSearch = kind === 'k' && !!rows && rows.length > 6
  const sorted = useMemo(() => orderRows(rows ?? [], order.field, order.dir), [rows, order])
  const visible = canSearch
    ? sorted.filter((r) => r.name.toLowerCase().includes(search.trim().toLowerCase()))
    : sorted
  const model = kind === 'm',
    overflow = visible.length > 5
  const total = rows?.every((r) => r.tokens !== null)
    ? rows.reduce((sum, r) => sum + (r.tokens ?? 0), 0)
    : null
  useLayoutEffect(() => {
    const el = list.current?.querySelector('.item')
    if (!el) return
    const resize = new ResizeObserver(() => setFold(Math.ceil(el.getBoundingClientRect().height * 5)))
    resize.observe(el)
    return () => resize.disconnect()
  }, [sorted, search])
  useLayoutEffect(() => {
    if (!overflow) close()
    if (list.current) list.current.scrollTop = 0
    list.current?.querySelectorAll<HTMLElement>('.item').forEach((el) => {
      const before = previous.current.get(el.dataset.id!)
      if (before !== undefined)
        animate(
          el,
          [
            { transform: `translateY(${before - el.getBoundingClientRect().top}px)` },
            { transform: 'none' },
          ],
          230,
        )
    })
    previous.current.clear()
  }, [sorted, overflow, search])
  useLayoutEffect(() => {
    if (box)
      animate(
        list.current?.parentElement ?? null,
        [
          { clipPath: `inset(0 0 calc(100% - ${box.height}px) 0 round 16px)` },
          { clipPath: 'inset(-48px round 16px)' },
        ],
        245,
      )
  }, [box])
  return (
    <div className="boardSlot" ref={ref} style={{ height: box?.height }}>
      <section
        className={`card board ${kind}${overflow ? ' overflowing' : ''}${box ? ' floating' : ''}`}
        style={vars({ '--fold': fold + 'px', '--base': (box?.height ?? 0) + 'px' })}
        onPointerEnter={(e) => {
          if (overflow) open(e.pointerType)
        }}
        onPointerMove={(e) => {
          if (overflow && (e.movementX || e.movementY)) open(e.pointerType)
        }}
        onPointerLeave={close}
        onFocus={(e) => {
          if (overflow && e.target.matches(':focus-visible:not(input)')) open()
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) close()
        }}
      >
        <div className="between">
          <h2>
            {model ? '模型用量' : '密钥用量'} <small>{rows?.length ?? '—'}</small>
          </h2>
          <div className="row">
            {canSearch && (
              <input
                className="find"
                placeholder="搜索密钥"
                aria-label="搜索密钥"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            {active !== undefined && (
              <button className="clear" onClick={() => pick()}>
                取消筛选 <Icon name="x" />
              </button>
            )}
          </div>
        </div>
        <div className="columns labels">
          <span>{model ? '模型' : '密钥'}</span>
          {columns.map(([field, label]) => (
            <Sort
              key={field}
              field={field}
              label={label}
              order={order}
              onChange={(next) => {
                list.current
                  ?.querySelectorAll<HTMLElement>('.item')
                  .forEach((el) => previous.current.set(el.dataset.id!, el.getBoundingClientRect().top))
                sort(next)
              }}
            />
          ))}
        </div>
        <div className="roll" ref={list}>
          {visible.map((r) => {
            const chosen = r.id === active,
              ratio = total && r.tokens !== null ? (100 * r.tokens) / total : null
            return (
              <div
                key={r.id}
                className={'columns item' + (chosen ? ' chosen' : '')}
                data-id={r.id}
                data-name={r.name}
                role="button"
                aria-pressed={chosen}
                aria-disabled={!r.id}
                tabIndex={r.id ? 0 : -1}
                onClick={() => {
                  if (r.id) pick(chosen ? undefined : r.id)
                }}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    e.currentTarget.click()
                  }
                }}
              >
                <span className="row itemName">
                  {chosen ? (
                    <Icon name="x" />
                  ) : model ? (
                    <i
                      className="mini"
                      style={vars({ '--c': colors[r.name.charCodeAt(0) % colors.length] })}
                    >
                      {r.name.slice(0, 1).toUpperCase()}
                    </i>
                  ) : (
                    <Icon name="key" />
                  )}
                  <span title={model ? r.name : `${r.name}${r.id ? ' · #' + r.id : ''}`}>{r.name}</span>
                  {model && !!r.id && <Copy value={r.name} label="模型名" inline />}
                </span>
                <span
                  className="portion"
                  title={
                    r.tokens === null
                      ? '未记录'
                      : `${num(r.tokens)} Token${ratio === null ? '' : ' · 占比 ' + ratio.toFixed(2) + '%'}`
                  }
                >
                  <i style={vars({ '--ratio': (ratio ?? 0) + '%' })} />
                  <b>{r.tokens === null ? '—' : short(r.tokens)}</b>
                </span>
                <span>{num(r.requests)}</span>
                <span title={rateHint}>{rateLabel(r.rate)}</span>
              </div>
            )
          })}
          {!visible.length && (
            <div className="empty">
              {rows ? '暂无匹配请求' : loading ? '加载中…' : error ? '统计暂不可用' : '无完整汇总'}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
