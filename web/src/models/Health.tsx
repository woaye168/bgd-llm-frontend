import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, dateTime } from '../shared'
import { health, healthLabels, type Performance } from './domain'

// Expanded catalogs must not issue an unbounded number of simultaneous reads.
const waiting: (() => void)[] = []
let active = 0
async function metrics(name: string, signal: AbortSignal) {
  if (active >= 4) await new Promise<void>((resolve) => waiting.push(resolve))
  else active++
  try {
    signal.throwIfAborted()
    return await api<Performance>(`/api/perf-metrics?model=${encodeURIComponent(name)}&hours=24`, {
      signal,
    })
  } finally {
    const next = waiting.shift()
    if (next) next()
    else active--
  }
}

const colors = ['var(--good)', '#c08022', '#e35c57', 'var(--muted)']
export function Health({ name, userId, now }: { name: string; userId: number; now: number }) {
  const query = useQuery({
    queryKey: ['models', userId, 'health', name, Math.floor(now / 3600)],
    queryFn: ({ signal }) => metrics(name, signal),
    staleTime: 45_000,
    refetchInterval: 60_000,
    retry: false,
  })
  const { buckets, current, rate, speed, first } = health(query.isError ? undefined : query.data, now)
  const [selected, set] = useState<number | null>(null)
  const wrap = useRef<HTMLDivElement>(null),
    tip = useRef<HTMLDivElement>(null)
  const bucket = selected === null ? undefined : buckets[selected]
  const description =
    bucket &&
    `${name} · ${healthLabels[bucket.state]} · ${dateTime(bucket.time).slice(5, 16)} – ${dateTime(Math.min(now, bucket.time + 3599)).slice(11, 16)}`
  useLayoutEffect(() => {
    if (!tip.current || selected === null) return
    const box = wrap.current!.children[selected].getBoundingClientRect(),
      tooltip = tip.current
    tooltip.style.left =
      Math.max(4, Math.min(innerWidth - tooltip.offsetWidth - 8, box.left + 12)) + 'px'
    tooltip.style.top =
      Math.max(4, Math.min(innerHeight - tooltip.offsetHeight - 8, box.bottom + 8)) + 'px'
  }, [selected, description])
  const inspecting = selected !== null
  useEffect(() => {
    if (!inspecting) return
    const hide = () => set(null),
      escape = (e: KeyboardEvent) => {
        if (e.key === 'Escape') hide()
      }
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) hide()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [inspecting])
  const status = query.isPending ? '加载中' : query.isError ? '暂不可用' : healthLabels[current]
  function inspect(x: number) {
    const rect = wrap.current!.getBoundingClientRect()
    set(Math.max(0, Math.min(23, Math.floor((24 * (x - rect.left)) / rect.width))))
  }
  return (
    <>
      <div className="mHealth">
        <div className="between">
          <span className="success" style={{ color: colors[current] }} title="最近完整小时的观测状态">
            <i className="dot" />
            {status}
          </span>
          <span>近 24 小时</span>
        </div>
        <div
          className="mHistory"
          ref={wrap}
          tabIndex={0}
          role="slider"
          aria-label={`${name} 每小时健康`}
          aria-valuemin={0}
          aria-valuemax={23}
          aria-valuenow={selected ?? 22}
          aria-valuetext={description ?? status}
          onPointerMove={(e) => inspect(e.clientX)}
          onPointerDown={(e) => inspect(e.clientX)}
          onPointerLeave={(e) => {
            if (e.pointerType !== 'touch') set(null)
          }}
          onFocus={(e) => {
            if (e.currentTarget.matches(':focus-visible')) set(22)
          }}
          onBlur={() => set(null)}
          onKeyDown={(e) => {
            const index = selected ?? 22
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') set(Math.min(index + 1, 23))
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') set(Math.max(index - 1, 0))
            else if (e.key === 'Home') set(0)
            else if (e.key === 'End') set(23)
            else return
            e.preventDefault()
          }}
        >
          {buckets.map((item) => (
            <i key={item.time} data-status={item.state} />
          ))}
        </div>
        {bucket && (
          <div
            id="tip"
            ref={tip}
            role="tooltip"
            style={{
              position: 'fixed',
              maxWidth: 'min(95vw, 360px)',
              overflowWrap: 'anywhere',
              whiteSpace: 'normal',
              pointerEvents: 'none',
            }}
          >
            {description}
          </div>
        )}
      </div>
      <div className="mStats">
        <div>
          <small>可用率</small>
          <b>{rate}</b>
        </div>
        <div>
          <small>首字延迟</small>
          <b>{first}</b>
        </div>
        <div>
          <small>输出速度</small>
          <b>{speed}</b>
        </div>
      </div>
    </>
  )
}
