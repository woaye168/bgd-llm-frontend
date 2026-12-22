import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { DAY, Icon, dayStart } from '../shared'
import {
  arrowDestination,
  bounds,
  calendar,
  choose,
  dateLabel,
  firstDay,
  initialSelection,
  outline,
  summarize,
  type Metric,
  type Selection,
  type UsageDay,
} from './model'
import './calendar.css'

export interface CalendarProps {
  start: number
  end: number
  now: number
  minutes: boolean
  days: UsageDay[]
  loading?: boolean
  error?: string
  scope?: string
  onApply: (start: number, end: number) => void
  onClose: () => void
}

function reveal(cell: HTMLElement | null) {
  const box = cell?.closest<HTMLElement>('#heatScroll')
  if (!cell || !box) return
  const frame = box.getBoundingClientRect(),
    target = cell.getBoundingClientRect()
  if (target.left < frame.left + 26 || target.right > frame.right - 3) {
    box.scrollLeft += target.left - frame.left - box.clientWidth * 0.7
  }
}

function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const destination = arrowDestination(event.key, index)
  if (destination === undefined) return
  event.preventDefault()
  const cell = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
    `[data-day="${destination}"]`,
  )
  if (cell) {
    cell.focus()
    reveal(cell)
  }
}

function draw(grid: HTMLElement) {
  const spans = new Map<number, { first: HTMLElement; last: HTMLElement }>()
  for (const cell of grid.querySelectorAll<HTMLElement>('.edge, .inSpan')) {
    const row = Number(cell.style.gridRowStart)
    const span = spans.get(row)
    if (span) span.last = cell
    else spans.set(row, { first: cell, last: cell })
  }
  const rows = new Map(
    Array.from(
      spans,
      ([row, { first, last }]) =>
        [
          row,
          {
            x1: first.offsetLeft - 2,
            x2: last.offsetLeft + last.offsetWidth + 2,
            y1: first.offsetTop - 2,
            y2: first.offsetTop + first.offsetHeight + 2,
          },
        ] as const,
    ),
  )
  grid.querySelector('path')?.setAttribute('d', outline(rows))
}

const Cell = memo(function Cell({
  cell,
  index,
  classes,
  pressed,
  focusable,
  inspect,
  select,
}: {
  cell: ReturnType<typeof calendar>['cells'][number]
  index: number
  classes: string
  pressed: boolean
  focusable: boolean
  inspect: (time: number) => void
  select: (time: number) => void
}) {
  return (
    <button
      type="button"
      className={classes}
      data-level={cell.level}
      data-day={index}
      aria-label={cell.label}
      aria-pressed={pressed}
      tabIndex={focusable ? 0 : -1}
      style={{ gridArea: `${cell.row}/${cell.col}` }}
      onFocus={() => inspect(cell.time)}
      onClick={() => select(cell.time)}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') inspect(cell.time)
      }}
      onKeyDown={(event) => move(event, index)}
    />
  )
})

export default function Calendar({
  start,
  end,
  now,
  minutes,
  days,
  loading,
  error,
  scope,
  onApply,
  onClose,
}: CalendarProps) {
  const modal = useRef<HTMLDialogElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState(() => initialSelection(start, end))
  const [hover, setHover] = useState<number | null>(null)
  const [metric, setMetric] = useState<Metric>('requests')
  const today = dayStart(now),
    first = firstDay(now)
  const { weeks, cells, months } = useMemo(() => calendar(days, today, metric), [days, today, metric])
  const committed = bounds(selection, now, minutes)
  const phase = committed.error ? 'error' : selection.phase
  const picking = phase === 'picking'
  const preview = picking && hover !== null && hover !== committed.a
  const fields = preview ? choose(selection, hover, now) : selection
  const { a, b } = preview ? bounds(fields, now, minutes) : committed
  const edge = committed.error ? today : committed.b
  const single = a === b
  const count = (b - a) / DAY + 1
  const partialDay = committed.start !== a || committed.end !== Math.min(now, b + DAY - 1)
  const prefix = preview ? '预览' : partialDay ? '按自然日合计' : single ? '所选时段' : '区间合计'
  const label = { initial: '当前范围', picking: '选择中', done: '已选定', error: '请检查时间' }[phase]
  const hint = picking
    ? preview
      ? '点击确定范围'
      : '再点一天确定范围，或直接应用单日'
    : phase === 'done'
      ? '点击日期重新选择'
      : '点一天选单日，再点一天选范围'
  const detail = hover === null || committed.error ? '' : cells[(hover - first) / DAY]?.label

  useLayoutEffect(() => {
    const dialog = modal.current!,
      target = grid.current!
    dialog.showModal()
    const onResize = () => {
      draw(target)
      reveal(target.querySelector('[tabindex="0"]'))
    }
    const observer = new ResizeObserver(onResize)
    observer.observe(target)
    observer.observe(dialog)
    return () => {
      observer.disconnect()
      dialog.close()
    }
  }, [])

  useLayoutEffect(() => {
    draw(grid.current!)
  }, [a, b, today, phase])
  useLayoutEffect(() => {
    reveal(grid.current!.querySelector('[tabindex="0"]'))
  }, [edge, today])

  const select = useMemo(
    () => (time: number) => {
      setHover(null)
      setSelection((prev) => choose(prev, time, now))
    },
    [now],
  )

  function edit(key: Exclude<keyof Selection, 'phase'>, value: string) {
    setHover(null)
    setSelection({ ...selection, phase: 'done', [key]: value })
  }

  function field(from: boolean) {
    const dateId = from ? 'd1' : 'd2',
      timeId = from ? 'clockFrom' : 'clockTo'
    const name = from ? '开始' : '结束'
    return (
      <div className="heatField">
        <input
          type="date"
          id={dateId}
          aria-label={name + '日期'}
          min={dateLabel(first)}
          max={dateLabel(today)}
          value={fields[dateId]}
          onChange={(event) => edit(dateId, event.currentTarget.value)}
          required
        />
        {minutes && (
          <input
            type="time"
            id={timeId}
            aria-label={name + '时间'}
            value={fields[timeId]}
            onChange={(event) => edit(timeId, event.currentTarget.value)}
            required
          />
        )}
      </div>
    )
  }

  function apply() {
    if (committed.error || preview) return
    if (minutes && phase === 'initial') onApply(start, Math.min(now, end))
    else onApply(committed.start, committed.end)
  }

  return createPortal(
    <dialog
      ref={modal}
      className="heatModal"
      data-phase={phase}
      aria-labelledby="heatTitle"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const r = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < r.left ||
          event.clientX > r.right ||
          event.clientY < r.top ||
          event.clientY > r.bottom
        )
          onClose()
      }}
    >
      <div className="between">
        <h2 id="heatTitle">指定时间</h2>
        <button type="button" className="plain" aria-label="关闭" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="stack">
        <div className="between heatCaption">
          <div className="row">
            <b>{minutes ? '个人用量' : '团队用量'}</b>
            <small>近一年</small>
          </div>
          <div className="segments" role="group" aria-label="热力图指标">
            {(['requests', 'tokens'] as const).map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={value === metric}
                onClick={() => {
                  setHover(null)
                  setMetric(value)
                }}
              >
                {value === 'tokens' ? 'Token' : '请求次数'}
              </button>
            ))}
          </div>
        </div>
        {minutes && scope && <small className="heatScope">{scope}</small>}
        <div className="selectionBar">
          <div className="selectionStatus" role="status" data-label={label}>
            {!committed.error && (
              <Icon name={picking ? 'selectEnd' : phase === 'done' ? 'check' : 'calendar'} />
            )}
            {label}
          </div>
          <strong id="rangeDates">
            {!committed.error && (single ? fields.d1 : `${fields.d1} 至 ${fields.d2} · ${count} 天`)}
          </strong>
          <span id="rangeHint">{!committed.error && hint}</span>
        </div>
        <div id="heatScroll">
          <div
            ref={grid}
            id="heatGrid"
            role="group"
            aria-label="用量日历"
            aria-busy={loading}
            className={!committed.error && (picking || !single) ? 'emphasis' : ''}
            style={{ '--weeks': weeks } as CSSProperties}
            onPointerLeave={() => setHover(null)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setHover(null)
            }}
          >
            {months.map(
              (month, i) =>
                month && (
                  <small key={i} style={{ gridArea: `1/${i + 2}` }}>
                    {month}
                  </small>
                ),
            )}
            {['一', '三', '五', '日'].map((name, i) => (
              <small className="weekday" key={name} style={{ gridArea: `${2 * i + 2}/1` }}>
                {name}
              </small>
            ))}
            {cells.map((cell, index) => {
              const t = cell.time
              let classes = 'heatCell'
              if (!committed.error) {
                if (t === a || t === b) classes += ' edge'
                if (t > a && t < b) classes += ' inSpan'
                if (picking && t === committed.a) classes += ' anchor'
                if (preview && t === hover) classes += ' target'
              }
              return (
                <Cell
                  key={t}
                  cell={cell}
                  index={index}
                  classes={classes}
                  focusable={t === edge}
                  pressed={!committed.error && t >= committed.a && t <= committed.b}
                  inspect={setHover}
                  select={select}
                />
              )
            })}
            <svg className="heatOutline" aria-hidden="true">
              <path />
            </svg>
          </div>
        </div>
        <div className="between heatInfo">
          <span id="dayValue" aria-live="polite">
            {committed.error || error || (loading ? '加载中…' : `${prefix}　${summarize(cells, a, b)}`)}
          </span>
          <span id="hoverDay">{detail}</span>
          <span className="heatLegend">
            少
            {[0, 1, 2, 3, 4].map((level) => (
              <i key={level} data-level={level} />
            ))}
            多
          </span>
        </div>
        <div className="between heatDates">
          <div className="row heatInputs">
            {field(true)}
            <span>至</span>
            {field(false)}
          </div>
          <div className="row">
            <button type="button" className="plain" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className={'primary heatApply' + (preview ? ' previewOnly' : '')}
              disabled={Boolean(committed.error) || preview}
              onClick={apply}
            >
              {preview ? '待确认' : picking ? '应用单日' : '应用'}
            </button>
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
