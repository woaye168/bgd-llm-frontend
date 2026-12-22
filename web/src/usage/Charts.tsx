import { memo, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { dateTime, Icon } from '../shared'
import {
  align,
  clipped,
  DAY,
  num,
  rateHint,
  rateLabel,
  short,
  type Metric,
  type Period,
  type Step,
} from './domain'
import { animate, Dialog, NumberParts, vars } from './ui'

const metrics = [
  ['tokens', 'Token 消耗', 'model'],
  ['requests', '请求次数', 'chart'],
  ['rate', '缓存命中率', 'cache'],
] as const
type Kind = (typeof metrics)[number][0]
type Hover = { at: number; anchor?: number }
type ChartProps = {
  period: Period
  step: Step
  totals: Metric | null
  bins: (Metric | null)[]
  loading: boolean
  chartError: boolean
  zoom: (range: Period) => void
  undo: () => void
}
const format = (kind: Kind, value: number | null) =>
  value === null
    ? '—'
    : kind === 'tokens'
      ? short(value)
      : kind === 'rate'
        ? rateLabel(value)
        : num(value)
function interval(range: Period, step: Step, showDate: boolean) {
  const a = dateTime(range.start),
    b = dateTime(range.end),
    same = a.slice(0, 10) === b.slice(0, 10)
  if (step === DAY) return a.slice(5, 10) + (same ? '' : ' – ' + b.slice(5, 10))
  return a.slice(showDate ? 5 : 11, 16) + ' – ' + b.slice(same ? 11 : 5, 16)
}
function scaleOf(kind: Kind, values: (number | null)[]) {
  if (kind === 'rate') return 100
  const max = values.reduce<number>((m, v) => Math.max(m, v ?? 0), 2)
  const unit = 10 ** Math.floor(Math.log10(max)) / 5
  return Math.ceil(max / unit) * unit
}
// Stop the curve at missing buckets. A gap never represents a zero sample.
function curve(values: (number | null)[], w: number, h: number, scale: number) {
  const size = w / values.length,
    dx = 0.37 * size
  let line = '',
    fill = '',
    segment = '',
    start = 0
  for (let i = 0; i < values.length; i++) {
    const value = values[i]
    if (value === null) continue
    const x = size * (i + 0.5),
      y = h * (1 - value / scale),
      prev = values[i - 1]
    if (prev == null) {
      start = values.length === 1 ? 0 : x
      segment = `M${start} ${y}`
    } else segment += `C${x - size + dx} ${h * (1 - prev / scale)} ${x - dx} ${y} ${x} ${y}`
    if (values[i + 1] == null) {
      if (values.length === 1) segment += `H${w}`
      else if (prev == null) segment += 'h.4'
      line += segment
      fill += `${segment}V${h}H${start}Z`
    }
  }
  return { line, fill }
}
const Drawing = memo(function Drawing({
  kind,
  values,
  scale,
  w,
  h,
  large,
  period,
  step,
}: {
  kind: Kind
  values: (number | null)[]
  scale: number
  w: number
  h: number
  large: boolean
  period: Period
  step: Step
}) {
  const count = values.length,
    band = w / Math.max(1, count),
    width = Math.min(34, Math.max(0.25, band * 0.61))
  const path = kind === 'requests' ? null : curve(values, w, h, scale)
  const id = `usage-${kind}-${large ? 'large' : 'small'}`
  const dates = period.end - period.start >= DAY
  const slots = Math.max(2, Math.min(12, Math.floor(w / (step !== DAY && dates ? 92 : 52))))
  const stride = Math.max(1, Math.ceil(count / slots))
  const svg = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    animate(
      svg.current,
      [
        { transform: 'scaleY(.92)', opacity: 0.45 },
        { transform: 'none', opacity: 1 },
      ],
      240,
    )
  }, [values])
  return (
    <>
      {[0, 0.5, 1].map((n) => (
        <span key={n} className="guide" style={{ bottom: `${100 * n}%` }}>
          <span>
            {kind === 'rate'
              ? `${100 * n}%`
              : format(kind, Math.round(n * scale)).replace(/\.00(?=[万亿])/, '')}
          </span>
        </span>
      ))}
      <svg
        ref={svg}
        style={{ transformOrigin: '50% 100%' }}
        width="100%"
        height="100%"
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="var(--hue)" stopOpacity=".24" />
            <stop offset="1" stopColor="var(--hue)" stopOpacity=".015" />
          </linearGradient>
        </defs>
        {path ? (
          <>
            <path d={path.fill} fill={`url(#${id})`} opacity={kind === 'tokens' ? 1 : 0.32} />
            <path d={path.line} stroke="var(--hue)" strokeWidth="2.35" />
          </>
        ) : (
          values.map((v, j) =>
            v ? (
              <rect
                key={j}
                x={band * (j + 0.5) - width / 2}
                y={h * (1 - v / scale)}
                width={width}
                height={(h * v) / scale}
                rx={Math.min(3, width / 4)}
                fill="var(--hue)"
                opacity=".84"
              />
            ) : null,
          )
        )}
      </svg>
      {Array.from({ length: Math.ceil(count / stride) }, (_, m) => {
        const j = m * stride,
          time = dateTime(align(period.start, step) + j * step)
        return (
          <span
            key={j}
            className="tick"
            style={{ left: `${Math.max(7, Math.min(93, (100 * (j + 0.5)) / count))}%` }}
          >
            {step === DAY ? time.slice(5, 10) : time.slice(dates ? 5 : 11, 16)}
          </span>
        )
      })}
    </>
  )
})

function Card({
  index,
  large = false,
  toggle,
  hover,
  onHover,
  period,
  step,
  bins,
  totals,
  zoom,
  undo,
  loading,
  chartError,
}: ChartProps & {
  index: number
  large?: boolean
  toggle: () => void
  hover: Hover | null
  onHover: (next: Hover | null) => void
}) {
  const [kind, title, icon] = metrics[index]
  const plot = useRef<HTMLDivElement>(null)
  const drag = useRef<{ anchor: number; start: number } | null>(null),
    timer = useRef(0)
  const [size, resize] = useState({ w: 280, h: 100 })
  useLayoutEffect(() => {
    const el = plot.current!,
      observer = new ResizeObserver(() =>
        resize({ w: Math.max(80, el.clientWidth), h: Math.max(50, el.clientHeight) }),
      )
    observer.observe(el)
    return () => {
      observer.disconnect()
      clearTimeout(timer.current)
    }
  }, [])
  useLayoutEffect(() => {
    drag.current = null
    clearTimeout(timer.current)
  }, [bins])
  const values = useMemo(() => bins.map((v) => v?.[kind] ?? null), [bins, kind])
  const scale = useMemo(() => scaleOf(kind, values), [kind, values])
  const count = values.length,
    j = hover?.at ?? -1,
    from = hover?.anchor ?? j,
    left = Math.min(j, from),
    right = Math.max(j, from)
  const v = (j < 0 ? totals?.[kind] : values[j]) ?? null
  const noData = useMemo(() => values.every((n) => n === null), [values])
  const empty = loading
    ? '加载中…'
    : chartError
      ? '统计暂不可用'
      : totals?.requests === 0
        ? '此时段无请求'
        : noData
          ? kind === 'rate'
            ? '暂无有效缓存样本'
            : '暂无该粒度数据'
          : ''
  const locate = (e: PointerEvent<HTMLDivElement>) =>
    Math.max(
      0,
      Math.min(
        count - 1,
        Math.floor(
          ((e.clientX - e.currentTarget.getBoundingClientRect().left) * count) /
            e.currentTarget.clientWidth,
        ),
      ),
    )
  const drill = (a: number, b = a) => {
    clearTimeout(timer.current)
    if (count) zoom(clipped(period, step, a, b))
  }
  return (
    <article className={`card signal s${index}`} data-metric={index}>
      <div className="between">
        <h3 className="row" title={kind === 'rate' ? rateHint : undefined}>
          <Icon name={icon} />
          {title}
        </h3>
        <button
          className="plain expand"
          aria-label={(large ? '关闭' : '放大') + title}
          onClick={toggle}
        >
          <Icon name={large ? 'x' : 'expand'} />
        </button>
      </div>
      <div className="between valueRow">
        <strong className="value" title={kind === 'rate' ? rateHint : v !== null ? num(v) : undefined}>
          <NumberParts value={format(kind, v)} />
        </strong>
      </div>
      <div
        className="plot"
        ref={plot}
        role="group"
        tabIndex={0}
        aria-label={`${title}，左右方向键切换时间，回车下钻，退格返回`}
        onPointerMove={(e) => {
          if (count) onHover({ at: locate(e), anchor: drag.current?.anchor })
        }}
        onPointerLeave={() => {
          if (!drag.current) onHover(null)
        }}
        onPointerDown={(e) => {
          if (!count || e.button !== 0 || !e.isPrimary) return
          clearTimeout(timer.current)
          const anchor = locate(e)
          drag.current = { anchor, start: Date.now() }
          if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId)
          onHover({ at: anchor, anchor })
        }}
        onPointerCancel={() => {
          drag.current = null
          onHover(null)
        }}
        onPointerUp={(e) => {
          if (!drag.current) return
          const { anchor, start } = drag.current,
            to = locate(e)
          drag.current = null
          onHover(null)
          if (anchor !== to) drill(anchor, to)
          else if (Date.now() - start < 450) timer.current = window.setTimeout(() => drill(to), 285)
        }}
        onDoubleClick={(e) => {
          e.preventDefault()
          clearTimeout(timer.current)
          undo()
        }}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'Enter', 'Backspace', 'Escape'].includes(e.key)) return
          e.preventDefault()
          if (e.key === 'Enter') drill(Math.max(0, j))
          else if (e.key === 'Backspace') undo()
          else if (e.key === 'Escape') {
            onHover(null)
            if (large) toggle()
          } else if (count)
            onHover({ at: Math.max(0, Math.min(count - 1, j + (e.key === 'ArrowLeft' ? -1 : 1))) })
        }}
        onBlur={() => {
          if (!drag.current) onHover(null)
        }}
      >
        <Drawing
          kind={kind}
          values={values}
          scale={scale}
          {...size}
          large={large}
          period={period}
          step={step}
        />
        {hover && count > 0 && (
          <>
            <div
              className="brush"
              style={{
                display: left === right ? 'none' : 'block',
                left: `${(left * 100) / count}%`,
                width: `${((1 + right - left) * 100) / count}%`,
              }}
            />
            <div
              className="cursor"
              style={vars({
                display: 'block',
                left: `${((j + 0.5) * 100) / count}%`,
                '--y': `${100 - (100 * (v ?? 0)) / scale}%`,
              })}
            >
              <i hidden={v === null} />
            </div>
          </>
        )}
        {empty && <div className="noSample">{empty}</div>}
      </div>
      <small className="interval">
        {hover
          ? interval(clipped(period, step, left, right), step, period.end - period.start >= DAY)
          : ''}
      </small>
    </article>
  )
}
export default function Charts(props: ChartProps) {
  const [hover, setHover] = useState<Hover | null>(null),
    [expanded, setExpanded] = useState<number | null>(null)
  const open = (next: number | null) => {
    setHover(null)
    setExpanded(next)
  }
  useLayoutEffect(() => {
    setHover(null)
  }, [props.bins])
  const shared = {
    ...props,
    hover,
    onHover: setHover,
    zoom: (p: Period) => {
      open(null)
      props.zoom(p)
    },
    undo: () => {
      open(null)
      props.undo()
    },
  }
  return (
    <>
      <section id="metrics" aria-label="个人用量">
        {metrics.map((m, index) => (
          <Card key={m[0]} {...shared} index={index} toggle={() => open(index)} />
        ))}
      </section>
      {expanded !== null && (
        <Dialog className="largeChart" title={metrics[expanded][1]} close={() => open(null)}>
          <Card {...shared} index={expanded} large toggle={() => open(null)} />
        </Dialog>
      )}
    </>
  )
}
