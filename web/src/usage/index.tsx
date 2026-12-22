import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import Calendar from '../calendar'
import { dateTime, Icon, type PageProps } from '../shared'
import {
  currency,
  DAY,
  defaultStep,
  HOUR,
  PAGE,
  preset,
  type Period,
  type Selection,
  type Step,
} from './domain'
import { useCalendar, useOverview, type LogOrder } from './source'
import Board from './Board'
import Charts from './Charts'
import Plans from './Plans'
import { Records } from './Records'
import { animate } from './ui'

const dates = ['今天', '昨天', '近 7 天', '近 30 天', '本月', '指定时间']
const units: [Step, string][] = [
  [300, '5 分钟'],
  [HOUR, '小时'],
  [DAY, '天'],
]
const natural: LogOrder = { field: 'time', dir: -1 }
type View = { range: number; step: Step; custom?: Period }
const today: View = { range: 0, step: HOUR }
function initial({ filters, now }: PageProps): View {
  const { start, end } = filters
  if (!start || !end || start > end || start > now) return today
  const span = { start, end: Math.min(end, now) }
  const index = dates.slice(0, 5).findIndex((_, i) => {
    const range = preset(i, now)
    return range.start === start && Math.abs(span.end - range.end) <= 60
  })
  return index === -1
    ? { range: 5, custom: span, step: defaultStep(span) }
    : { range: index, step: index < 2 ? HOUR : DAY }
}
function Segments({
  title,
  choices,
  value,
  select,
}: {
  title: string
  choices: [number, string][]
  value: number
  select: (n: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null),
    previous = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    const root = ref.current!,
      button = root.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    const from = previous.current
    previous.current = button
    if (!button || !from || button === from || matchMedia('(prefers-reduced-motion: reduce)').matches)
      return
    const runner = document.createElement('span')
    runner.className = 'runner'
    root.appendChild(runner)
    root.classList.add('moving')
    const position = (b: HTMLElement) => ({
      left: b.offsetLeft + 'px',
      top: b.offsetTop + 'px',
      width: b.offsetWidth + 'px',
      height: b.offsetHeight + 'px',
    })
    const animation = runner.animate([position(from), position(button)], {
      duration: 215,
      easing: 'cubic-bezier(.19,.78,.24,1)',
    })
    const cleanup = () => {
      runner.remove()
      root.classList.remove('moving')
    }
    animation.onfinish = cleanup
    return () => {
      animation.cancel()
      cleanup()
    }
  }, [value])
  return (
    <div ref={ref} className="segments" role="group" aria-label={title}>
      {choices.map(([id, label]) => (
        <button key={id} aria-pressed={value === id} onClick={() => select(id)}>
          {label === '指定时间' && <Icon name="calendar" />}
          {label}
        </button>
      ))}
    </div>
  )
}
function Chip({
  icon,
  title,
  label,
  clear,
}: {
  icon: string
  title: string
  label: string
  clear: () => void
}) {
  return (
    <button
      className={'chip' + (icon === 'undo' ? ' periodChip' : '')}
      title={label}
      aria-label={`${title}：${label}，移除`}
      onClick={clear}
    >
      <Icon name={icon} />
      <span>{label}</span>
      <Icon name="x" />
    </button>
  )
}
function Overview(props: PageProps) {
  const { user, now, filters, status } = props
  const [view, setView] = useState(() => initial(props)),
    [selection, setSelection] = useState<Selection>({ model: filters.model, tokenId: filters.tokenId })
  const [page, setPage] = useState(0),
    [order, setOrder] = useState(natural),
    [calendar, open] = useState(false)
  const history = useRef<View[]>([]),
    { model, tokenId } = selection
  const money = useMemo(() => currency(status), [status])
  const period = useMemo(() => view.custom ?? preset(view.range, now), [view.custom, view.range, now])
  const { start, end } = period
  const data = useOverview(user.id, period, selection, view.step, page, order, now)
  const keyName = data.keys?.find((r) => r.id === tokenId)?.name || `密钥 #${tokenId}`
  const days = useCalendar(
    user.id,
    selection,
    now,
    calendar,
    period,
    data.selected,
    Number(status.log_max_range_days) || 365,
  )
  useLayoutEffect(() => {
    if (data.total !== null && page > 0 && page * PAGE >= data.total)
      setPage(Math.max(0, Math.ceil(data.total / PAGE) - 1))
    if (!data.selected && !data.logLoading && order !== natural) setOrder(natural)
  }, [data.total, page, data.selected, data.logLoading, order])
  useLayoutEffect(() => {
    animate(document.querySelector('#records .filters'), [
      { transform: 'translateY(3px)', opacity: 0.4 },
      { transform: 'none', opacity: 1 },
    ])
  }, [model, tokenId, start])
  function filter(value: Selection) {
    setSelection(value)
    setPage(0)
  }
  function change(next: View) {
    setView(next)
    setPage(0)
    setOrder(natural)
  }
  function zoom(custom: Period) {
    open(false)
    if (custom.start === start && custom.end === end) return
    history.current.push(view)
    change({ range: 5, custom, step: defaultStep(custom) })
  }
  function undo() {
    if (view.custom) change(history.current.pop() ?? today)
  }
  const chips =
    view.custom || model || tokenId ? (
      <div className="filters" role="group" aria-label="使用记录筛选">
        {view.custom && (
          <Chip
            icon="undo"
            title="时间"
            label={`${dateTime(start).slice(5, 16)} – ${dateTime(end).slice(5, 16)}`}
            clear={undo}
          />
        )}
        {model && <Chip icon="model" title="模型" label={model} clear={() => filter({ tokenId })} />}
        {!!tokenId && <Chip icon="key" title="密钥" label={keyName} clear={() => filter({ model })} />}
        {(!!tokenId || model) && (
          <button className="plain blue" onClick={() => filter({})}>
            清空筛选
          </button>
        )}
      </div>
    ) : null
  return (
    <>
      <Plans now={now} user={user.id} money={money} sample={data.selected} />
      <div className="toolbar" id="toolbar">
        <div className="between tools">
          <div className="row dates">
            <Segments
              title="时间范围"
              choices={dates.map((label, i) => [i, label])}
              value={view.range}
              select={(range) => {
                if (range === 5) {
                  open(true)
                  return
                }
                history.current = []
                change({ range, step: range < 2 ? HOUR : DAY })
              }}
            />
          </div>
          <div className="row resolution">
            <Segments
              title="统计粒度"
              choices={units}
              value={view.step}
              select={(n) => setView({ ...view, step: n as Step })}
            />
          </div>
        </div>
      </div>
      <Charts
        period={period}
        step={view.step}
        totals={data.totals}
        bins={data.bins}
        loading={data.loading}
        chartError={data.chartError}
        zoom={zoom}
        undo={undo}
      />
      {(data.notice || data.rankError || data.chartError) && (
        <small className="row wrap" role="status">
          {data.notice}
          {(data.rankError || data.chartError) && (
            <button className="plain" onClick={data.retry}>
              部分统计读取失败，重试
            </button>
          )}
        </small>
      )}
      <div id="boards">
        <Board
          kind="m"
          rows={data.models}
          active={model}
          pick={(v) => filter({ tokenId, model: typeof v === 'string' ? v : undefined })}
          loading={data.loading}
          error={data.rankError}
        />
        <Board
          kind="k"
          rows={data.keys}
          active={tokenId}
          pick={(v) => filter({ model, tokenId: typeof v === 'number' ? v : undefined })}
          loading={data.loading}
          error={data.rankError}
        />
      </div>
      <Records
        rows={data.records}
        total={data.total}
        order={data.selected ? order : natural}
        change={(next) => {
          setOrder(next)
          setPage(0)
        }}
        canSort={!!data.selected}
        page={page}
        go={setPage}
        chips={chips}
        money={money}
        loading={data.logLoading}
        error={data.logError}
        retry={data.retry}
        pick={(id) =>
          filter(
            typeof id === 'number'
              ? { model, tokenId: id === tokenId ? undefined : id }
              : { tokenId, model: id === model ? undefined : id },
          )
        }
      />
      {calendar && (
        <Calendar
          start={start}
          end={end}
          now={now}
          minutes
          {...days}
          scope={[model, tokenId ? `${keyName} · 仅展示当前可核对的完整日期` : null]
            .filter(Boolean)
            .join(' · ')}
          onApply={(start, end) => zoom({ start, end })}
          onClose={() => open(false)}
        />
      )}
    </>
  )
}
export default function Usage(props: PageProps) {
  return <Overview key={JSON.stringify([props.user.id, props.filters])} {...props} />
}
