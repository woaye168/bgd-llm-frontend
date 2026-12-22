import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { api, dayStart } from '../shared'
import {
  healthPath,
  liveHours,
  liveStats,
  requestAt,
  requestDetails,
  requestView,
  resultLabels,
  type LiveMetrics,
  type RequestHealth,
  type RequestSample,
} from './requests'
import './requests.css'

// Expanded catalogs must not issue an unbounded number of simultaneous reads.
const waiting: (() => void)[] = []
let active = 0
async function queued<T>(signal: AbortSignal, read: () => Promise<T>) {
  if (active >= 4) await new Promise<void>((resolve) => waiting.push(resolve))
  else active++
  try {
    signal.throwIfAborted()
    return await read()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else active--
  }
}

function RequestHistory({ name, samples }: { name: string; samples: RequestSample[] }) {
  const [selection, set] = useState<{ index: number; pinned: boolean } | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const last = samples.length - 1
  const index = selection?.index ?? last
  const sample = samples[index] ?? samples[last]
  const result = resultLabels[sample.state]
  const position = index === last ? '最新一次' : `倒数第 ${samples.length - index} 次`
  const details = requestDetails(sample)
  const description = [position, result, ...details.map((pair) => pair.join(' '))].join('，')
  const inspecting = selection !== null

  // A rolling set of samples may no longer have the same request at a given index.
  useLayoutEffect(() => set(null), [samples])
  useLayoutEffect(() => {
    const tooltip = tip.current
    const box = wrap.current?.children[index]?.getBoundingClientRect()
    if (!tooltip || !box) return
    const x = box.left + box.width / 2 - tooltip.offsetWidth / 2
    const y = box.top - tooltip.offsetHeight - 10
    tooltip.style.left = Math.max(6, Math.min(innerWidth - tooltip.offsetWidth - 6, x)) + 'px'
    tooltip.style.top =
      Math.max(6, y >= 6 ? y : Math.min(box.bottom + 10, innerHeight - tooltip.offsetHeight - 6)) + 'px'
  }, [index, inspecting, description])
  useEffect(() => {
    if (!inspecting) return
    const hide = () => set(null)
    const escape = (e: KeyboardEvent) => {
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

  function hit(x: number) {
    const ticks = wrap.current!.children
    return requestAt(
      x,
      ticks[0].getBoundingClientRect().left,
      ticks[last].getBoundingClientRect().right,
      samples.length,
    )
  }
  function toggle(at: number | null) {
    set(at === null || (selection?.pinned && index === at) ? null : { index: at, pinned: true })
  }
  return (
    <>
      <div
        className="mHistory"
        ref={wrap}
        tabIndex={0}
        role="slider"
        aria-label={`${name} 最近请求`}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index}
        aria-valuetext={description}
        data-pinned={selection?.pinned}
        onPointerMove={(e) => {
          if (
            e.pointerType === 'touch' ||
            selection?.pinned ||
            document.querySelector('.mHistory[data-pinned=true]')
          )
            return
          const at = hit(e.clientX)
          if (at !== selection?.index) set(at === null ? null : { index: at, pinned: false })
        }}
        onPointerLeave={() => {
          if (!selection?.pinned) set(null)
        }}
        onClick={(e) => toggle(e.detail ? hit(e.clientX) : index)}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) set({ index: last, pinned: false })
        }}
        onBlur={() => set(null)}
        onKeyDown={(e) => {
          let at = index
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') at = Math.min(index + 1, last)
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') at = Math.max(index - 1, 0)
          else if (e.key === 'Home') at = 0
          else if (e.key === 'End') at = last
          else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            toggle(index)
            return
          } else return
          e.preventDefault()
          set({ index: at, pinned: true })
        }}
      >
        {samples.map((item, i) => (
          <i key={i} data-status={item.state} data-selected={selection?.index === i} />
        ))}
      </div>
      {selection &&
        createPortal(
          <div className="mHealthTip" ref={tip} role="tooltip">
            <div>
              <strong>
                <i className="dot" data-status={sample.state} />
                {result}
              </strong>
              <span>{position}</span>
            </div>
            {details.map(([key, value]) => (
              <div key={key}>
                <span>{key}</span>
                <b>{value}</b>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}

interface Props {
  name: string
  userId: number
  now: number
  start: number
  end: number
}

export function Health({ name, userId, now, start, end }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (!window.IntersectionObserver) {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), {
      rootMargin: '200px 0px',
    })
    observer.observe(root.current!)
    return () => observer.disconnect()
  }, [])

  const path = healthPath(name, start, end)
  const live = dayStart(end) === dayStart(now)
  const query = useQuery({
    queryKey: ['models', userId, 'health', path],
    queryFn: ({ signal }) =>
      queued(signal, async () => requestView(await api<RequestHealth>(path, { signal }))),
    enabled: near,
    subscribed: near,
    staleTime: 45_000,
    refetchInterval: live ? 60_000 : false,
    retry: false,
  })
  const view = query.isError ? undefined : query.data
  const hours = liveHours(start, end, now)
  const readLive = near && !!view?.samples.length && hours !== null
  const metrics = useQuery({
    queryKey: ['models', userId, 'liveMetrics', name, dayStart(start), hours],
    queryFn: ({ signal }) =>
      queued(signal, () =>
        api<LiveMetrics>(`/api/perf-metrics?model=${encodeURIComponent(name)}&hours=${hours}`, {
          signal,
        }),
      ),
    enabled: readLive,
    subscribed: readLive,
    staleTime: 45_000,
    refetchInterval: 60_000,
    retry: false,
  })
  const official =
    hours && view?.samples.length && !metrics.isError ? liveStats(metrics.data, start, now) : null
  const stats = official ?? view
  const labels = {
    critical: '连续失败',
    warning: '部分异常',
    normal: live ? '运行正常' : '表现正常',
    unknown: view?.samples.length ? '结果不明' : '暂无数据',
  }
  const status = view ? labels[view.state] : query.isError ? '暂不可用' : '加载中'
  return (
    <>
      <div className="mHealth" ref={root}>
        <div className="between">
          <span
            className="success"
            data-state={view?.state ?? 'unknown'}
            title="按最近请求判定：连续两次失败优先；成功率低于 90% 为部分异常。服务端异常中断计为不成功，结果不明不参与计算。"
          >
            <i className="dot" />
            {status}
          </span>
          <span>{view?.count}</span>
        </div>
        {view?.samples.length ? (
          <RequestHistory key={path} name={name} samples={view.samples} />
        ) : (
          <div className="mHistory">{view?.empty ?? (query.isError ? '无法读取请求数据' : '')}</div>
        )}
        {stats?.scope === 'recent' && <small className="mRequestScope">指标仅按近期样本统计</small>}
      </div>
      <div className="mStats" data-scope={stats?.scope ?? 'none'}>
        <div>
          <small>成功率</small>
          <b>{stats?.rate ?? '—'}</b>
        </div>
        <div>
          <small>首字延迟</small>
          <b>{stats?.first ?? '—'}</b>
        </div>
        <div>
          <small>输出速度</small>
          <b>{stats?.speed ?? '—'}</b>
        </div>
      </div>
    </>
  )
}
