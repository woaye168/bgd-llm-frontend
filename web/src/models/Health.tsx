import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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

const colors = {
  excellent: 'var(--good)',
  good: 'var(--good)',
  warning: '#c08022',
  critical: '#e35c57',
  unknown: 'var(--muted)',
}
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
  const period =
    bucket &&
    `${dateTime(bucket.time).slice(5, 16)} – ${selected === 23 ? '现在' : dateTime(bucket.time + 3600).slice(11, 16)}`
  const missing = query.isPending ? '加载中' : query.isError ? '暂不可用' : '暂无请求数据'
  const details =
    bucket && bucket.state !== 'unknown'
      ? [
          ['成功率', bucket.rate],
          ['首字延迟', bucket.first],
          ['输出速度', bucket.speed],
        ]
      : []
  const label = bucket?.multiple ? '最低成功率样本' : ''
  const description =
    bucket &&
    [
      period,
      label,
      details.length ? healthLabels[bucket.state] : missing,
      ...details.map((pair) => pair.join(' ')),
    ]
      .filter(Boolean)
      .join('，')
  useLayoutEffect(() => {
    if (!tip.current || selected === null) return
    const box = wrap.current!.children[selected].getBoundingClientRect(),
      tooltip = tip.current
    tooltip.style.left =
      Math.max(4, Math.min(innerWidth - tooltip.offsetWidth - 8, box.left + 12)) + 'px'
    const top =
      box.bottom + 8 + tooltip.offsetHeight <= innerHeight - 4
        ? box.bottom + 8
        : box.top - tooltip.offsetHeight - 8
    tooltip.style.top = Math.max(4, top) + 'px'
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
          <span
            className="success"
            style={{ color: colors[current] }}
            title="按近 24 小时整体请求成功率判定，包含当前小时"
          >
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
          aria-valuenow={selected ?? 23}
          aria-valuetext={description ?? status}
          onPointerMove={(e) => inspect(e.clientX)}
          onPointerDown={(e) => inspect(e.clientX)}
          onPointerLeave={(e) => {
            if (e.pointerType !== 'touch') set(null)
          }}
          onFocus={(e) => {
            if (e.currentTarget.matches(':focus-visible')) set(23)
          }}
          onBlur={() => set(null)}
          onKeyDown={(e) => {
            const index = selected ?? 23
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
        {bucket &&
          createPortal(
            <div className="mHealthTip" ref={tip} role="tooltip">
              <strong>
                {name} · {details.length ? healthLabels[bucket.state] : missing}
              </strong>
              <div>{period}</div>
              {label && <div>{label}</div>}
              {details.map(([key, value]) => (
                <div key={key}>
                  <span>{key}</span>
                  <b>{value}</b>
                </div>
              ))}
            </div>,
            document.body,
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
