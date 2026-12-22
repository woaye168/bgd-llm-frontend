import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../shared'
import {
  memberRows,
  num,
  share,
  short,
  type Metric,
  type Order,
  type Person,
  type Summary,
} from './domain'
import { Dot, Drawer, Emblem, Face, motion } from './visuals'

type BoardProps = {
  members?: boolean
  label: string
  count: number
  filter?: ReactNode
  headings: ReactNode
  notice?: ReactNode
  children: (visible: number) => ReactNode
}

// Keep the closed height in the grid so floating a board never moves the next one.
function Board({ members, label, count, filter, headings, notice, children }: BoardProps) {
  const limit = members ? 7 : 5,
    overflow = count > limit
  const article = useRef<HTMLElement>(null),
    list = useRef<HTMLDivElement>(null),
    toggle = useRef<HTMLButtonElement>(null)
  const timer = useRef<number>(undefined)
  const [mode, setMode] = useState<'folded' | 'hover' | 'locked'>('folded')
  const expanded = overflow && mode !== 'folded'
  const locked = mode === 'locked'
  function fold() {
    window.clearTimeout(timer.current)
    setMode('folded')
  }
  useEffect(() => {
    if (!overflow) {
      fold()
      return
    }
    const outside = (event: PointerEvent) => {
      if (!article.current?.contains(event.target as Node) && !document.querySelector('dialog[open]'))
        fold()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) fold()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      window.clearTimeout(timer.current)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [overflow])
  useLayoutEffect(() => {
    if (!overflow) return
    const el = article.current!,
      body = list.current!,
      slot = el.parentElement!
    function resize() {
      const item = body.children[limit] as HTMLElement | undefined
      if (!item) return
      const base = item.offsetTop
      const extra = el.offsetHeight - body.offsetHeight
      const cap = Math.max(base, Math.min(innerHeight * 0.83 - extra, body.scrollHeight))
      const top = slot.getBoundingClientRect().top
      const offset = Math.max(0, Math.min(cap - base, top - 12, top + cap + extra - innerHeight + 12))
      slot.style.height = base + extra + 'px'
      body.style.maxHeight = (expanded ? cap : base) + 'px'
      el.style.top = expanded ? `${-offset}px` : ''
      if (!expanded) body.scrollTop = 0
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    observer.observe(body.children[0])
    window.addEventListener('resize', resize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
    }
  }, [overflow, expanded, count, limit, filter])
  const previous = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const positions = new Map<string, number>()
    const animate = motion()
    for (const el of list.current!.querySelectorAll<HTMLElement>('[data-rid]')) {
      const id = el.dataset.rid!,
        top = el.offsetTop,
        old = previous.current.get(id)
      positions.set(id, top)
      if (animate && old !== undefined && top !== old)
        el.animate([{ transform: `translateY(${old - top}px)` }, { transform: 'none' }], {
          duration: 225,
          easing: 'ease-out',
        })
    }
    previous.current = positions
  })
  useLayoutEffect(() => {
    if (expanded && motion())
      article.current!.animate(
        [
          { clipPath: 'inset(0 0 24px round 16px)', opacity: 0.85 },
          { clipPath: 'inset(0 round 16px)', opacity: 1 },
        ],
        { duration: 200, easing: 'ease-out' },
      )
  }, [expanded])

  const title = (
    <>
      <h2>{members ? '成员用量排行' : '模型使用排行'}</h2>
      {overflow && (
        <button
          ref={toggle}
          className={`plain rToggle${locked ? ' fixedRank' : ''}`}
          title={locked ? '收起' : '展开并固定'}
          aria-expanded={expanded}
          aria-pressed={locked}
          onClick={() => {
            window.clearTimeout(timer.current)
            setMode(locked ? 'folded' : 'locked')
          }}
        >
          {count} {members ? '人' : '个'} <Icon name="expand" />
        </button>
      )}
    </>
  )
  const board = (
    <article
      ref={article}
      id={members ? 'memberRank' : undefined}
      className={`card mRank ${members ? 'mMembers' : 'mPopular'}${expanded ? ' rFloat' : ''}`}
      onPointerEnter={(event) => {
        window.clearTimeout(timer.current)
        if (
          overflow &&
          !locked &&
          event.pointerType === 'mouse' &&
          matchMedia('(hover:hover)').matches
        ) {
          timer.current = window.setTimeout(() => {
            if (article.current?.matches(':hover')) setMode('hover')
          }, 190)
        }
      }}
      onPointerLeave={() => {
        window.clearTimeout(timer.current)
        if (!locked)
          timer.current = window.setTimeout(() => {
            if (!article.current?.querySelector(':focus-visible')) fold()
          }, 190)
      }}
      onBlur={(event) => {
        if (
          mode === 'hover' &&
          !event.currentTarget.contains(event.relatedTarget) &&
          !event.currentTarget.matches(':hover')
        )
          fold()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded) {
          fold()
          toggle.current?.focus({ preventScroll: true })
        }
      }}
    >
      <div className="between mRankHead">
        {members ? (
          <div className="row wrap">
            {title}
            {filter}
          </div>
        ) : (
          title
        )}
        <small>{label}</small>
      </div>
      <div className="mRLine mRHeader">
        <span>#</span>
        {headings}
      </div>
      <div className="mRows" ref={list} style={{ position: 'relative' }}>
        {count ? (
          children(expanded ? count : limit)
        ) : (
          <div className="rankEmpty">{notice ?? '所选时段暂无使用记录'}</div>
        )}
      </div>
    </article>
  )
  return overflow ? <div className="rSlot">{board}</div> : board
}

function MemberDetails({
  person,
  metric,
  label,
  close,
}: {
  person: Person
  metric: Metric
  label: string
  close: () => void
}) {
  const cells = [...person.cells.values()].sort((a, b) => b[metric] - a[metric])
  return (
    <Drawer
      title={
        <>
          <Face person={person} />
          {person.name}
        </>
      }
      onClose={close}
    >
      <div className="between">
        <small>
          账号　{person.account}　·　ID {person.id}
        </small>
      </div>
      <div className="between">
        <h3>{label}</h3>
        <small>{cells.length} 个模型</small>
      </div>
      <div className="mTotals">
        <div>
          <small>请求次数</small>
          <b>{num(person.requests)}</b>
        </div>
        <div>
          <small>Token</small>
          <b title={num(person.tokens)}>{short(person.tokens)}</b>
        </div>
      </div>
      <h3>全部模型 · 按{metric === 'tokens' ? ' Token ' : '请求次数'}占比排序</h3>
      {cells.map((cell) => {
        const ratio = share(cell[metric], person[metric])
        return (
          <div className="mBreak" key={cell.model.name}>
            <div className="between">
              <b className="row">
                <Dot model={cell.model} />
                {cell.model.name}
              </b>
              <b>{ratio}</b>
            </div>
            <div>
              <i style={{ width: ratio === '—' ? 0 : ratio, background: cell.model.tone }} />
            </div>
            <small>
              {num(cell.requests)} 次请求　·　{num(cell.tokens)} Token
            </small>
          </div>
        )
      })}
    </Drawer>
  )
}

export function Ranks({
  summary,
  metric,
  onMetric,
  focus,
  onFocus,
  label,
  notice,
}: {
  summary: Summary
  metric: Metric
  onMetric: (metric: Metric) => void
  focus: string
  onFocus: (name: string) => void
  label: string
  notice?: ReactNode
}) {
  const [order, setOrder] = useState<Order>('requests')
  const [selected, setSelected] = useState<number>()
  const selectedPerson = selected === undefined ? undefined : summary.persons.get(selected)
  const entries = [...summary.entries.values()].sort(
    (a, b) => b[order] - a[order] || b.requests - a.requests,
  )
  const max = entries[0]?.[order] || 1
  const users = memberRows(summary, focus, metric)
  const model = summary.entries.get(focus)?.model
  function sort(field: Order, member = false) {
    const current = (member ? metric : order) === field
    const title = { requests: '请求次数', tokens: 'Token', people: '人数' }[field]
    return (
      <button
        className="plain mOrder"
        aria-pressed={current}
        onClick={() => {
          if (!member) setOrder(field)
          if (field !== 'people') onMetric(field)
        }}
      >
        {title}
        {current ? ' ↓' : ' ↕'}
      </button>
    )
  }
  return (
    <section id="mTeam" className="mRanks" aria-label="同事用量排行">
      <Board
        label={label}
        count={notice ? 0 : entries.length}
        notice={notice}
        headings={
          <>
            <span>模型</span>
            {sort('people')}
            {sort('requests')}
            {sort('tokens')}
          </>
        }
      >
        {(visible) =>
          entries.map((entry, i) => {
            const { model, people, requests, tokens } = entry
            return (
              <button
                key={model.name}
                tabIndex={i < visible ? 0 : -1}
                className="mRLine mRItem"
                data-rid={'model' + model.name}
                data-rankmodel={model.name}
                title={`查看 ${model.name} 的成员排行`}
                aria-pressed={model.name === focus}
                onClick={() => onFocus(model.name)}
              >
                <span className="mOrdinal">{i + 1}</span>
                <span className="mRModel">
                  <Emblem model={model} />
                  <span>
                    {model.name}
                    <i>
                      <i
                        style={{
                          width: `${entry[order] ? Math.max(1, (100 * entry[order]) / max) : 0}%`,
                          background: model.tone,
                        }}
                      />
                    </i>
                  </span>
                </span>
                <span>{people} 人</span>
                <span>{num(requests)}</span>
                <span title={`${num(tokens)} Token`}>{short(tokens)}</span>
              </button>
            )
          })
        }
      </Board>
      <Board
        members
        label={label}
        count={notice ? 0 : users.length}
        notice={notice}
        filter={
          model && (
            <button
              className="clear"
              aria-label="显示全部模型的成员排行"
              onClick={() => onFocus(model.name)}
            >
              <Dot model={model} />
              {model.name}
              <Icon name="x" />
            </button>
          )
        }
        headings={
          <>
            <span>成员 / 账号</span>
            <span>{model ? '占个人用量' : '常用模型'}</span>
            {sort('requests', true)}
            {sort('tokens', true)}
          </>
        }
      >
        {(visible) =>
          users.map(({ person, usage }, i) => {
            const ratio = share(usage[metric], person[metric]),
              { favorite } = person
            return (
              <button
                key={person.id}
                data-rid={'member' + person.id}
                tabIndex={i < visible ? 0 : -1}
                className="mRLine mRItem mPerson"
                title={`查看 ${person.name} 的全部模型用量`}
                onClick={() => setSelected(person.id)}
              >
                <span className="mOrdinal">{i + 1}</span>
                <span className="mIdentity">
                  <Face person={person} />
                  <span>
                    <b>{person.name}</b>
                    <small>{person.account}</small>
                  </span>
                </span>
                {model ? (
                  <span
                    title={`占此成员全部模型${metric === 'requests' ? '请求次数' : ' Token'}的比例`}
                    className="mShare"
                  >
                    <i>
                      <i style={{ width: ratio === '—' ? 0 : ratio, background: model.tone }} />
                    </i>
                    {ratio}
                  </span>
                ) : (
                  <span
                    className="mTopModel"
                    title={`${num(favorite.requests)} 次请求，占比 ${share(favorite.requests, person.requests)}`}
                  >
                    <Dot model={favorite.model} />
                    {favorite.model.name}
                  </span>
                )}
                <span>{num(usage.requests)}</span>
                <span title={`${num(usage.tokens)} Token`}>{short(usage.tokens)}</span>
              </button>
            )
          })
        }
      </Board>
      {selectedPerson && (
        <MemberDetails
          person={selectedPerson}
          metric={metric}
          label={label}
          close={() => setSelected(undefined)}
        />
      )}
    </section>
  )
}
