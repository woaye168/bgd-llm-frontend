import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, dateTime, Icon } from '../shared'
import { align, count, DAY, object, subscriptionUsage, text, type Money, type Log } from './domain'
import { windowQuery } from './source'
import { animate, Datum, Dialog, NumberParts, useHoverPanel, vars } from './ui'

const palette: Record<string, string> = {
  gpt: '#6952de',
  claude: '#c45c32',
  gemini: '#3478e7',
  kimi: '#098e86',
  default: '#667287',
}
const cycles: Record<string, string[]> = {
  daily: ['日套餐', '今日', '每日'],
  weekly: ['周套餐', '本周', '每周'],
  monthly: ['月套餐', '本月', '每月'],
  custom: ['定期套餐', '本期', '每期'],
  never: ['套餐', '累计', '总'],
}
type Props = { user: number; now: number; money: Money; sample: Log[] | undefined }
function getSubscription(item: unknown) {
  const s = object(object(item).subscription),
    id = count(s.id),
    plan = count(s.plan_id),
    limit = count(s.amount_total),
    used = count(s.amount_used)
  if (!id || !plan || limit === null || used === null) throw new Error('订阅数据不完整')
  return {
    id,
    plan,
    limit,
    used,
    next: count(s.next_reset_time),
    start: count(s.start_time),
    end: count(s.end_time),
    status: text(s.status),
  }
}
function getPlan(value: unknown) {
  const plan = object(object(value).plan)
  return { id: count(plan.id), name: text(plan.title), reset: text(plan.quota_reset_period) }
}
function describe(
  s: ReturnType<typeof getSubscription>,
  p: ReturnType<typeof getPlan> | undefined,
  now: number,
  sample?: Log[],
) {
  const name =
    p?.name ||
    sample?.find((r) => r.subscriptionId === s.id && r.billing.name !== r.billing.label)?.billing
      .name ||
    `订阅 #${s.id}`
  const theme = name.match(/gpt|claude|gemini|kimi/i)?.[0].toLowerCase() || 'default'
  const remaining = s.limit > 0 ? Math.max(0, s.limit - s.used) : null
  const pct = remaining === null ? null : (100 * remaining) / s.limit
  const [cycle, period, frequency] = cycles[p?.reset || ''] ?? ['订阅', '当前', '总']
  const minutes = s.next ? Math.max(0, Math.ceil((s.next - now) / 60)) : null
  const until =
    minutes === null
      ? p?.reset === 'never'
        ? '不重置'
        : '未记录'
      : minutes === 0
        ? '等待重置'
        : `${minutes >= 1440 ? Math.floor(minutes / 1440) + ' 天 ' : ''}${Math.floor((minutes % 1440) / 60)} 小时 ${minutes % 60} 分`
  return {
    ...s,
    name,
    theme,
    color: palette[theme],
    remaining,
    pct,
    cycle,
    period,
    frequency,
    until,
    reset: minutes ? until + '后重置' : until,
  }
}
type Plan = ReturnType<typeof describe>
function Mark({ theme }: { theme: string }) {
  const paths: Record<string, string> = {
    gemini: 'M14 1Q15 13 27 14Q15 15 14 27Q13 15 1 14Q13 13 14 1Z',
    kimi: 'M4 4H9V13L18 4H25L14 15L25 24H18L9 16V24H4Z',
    default: 'M14 2L26 8V20L14 26L2 20V8ZM14 7L7 11V17L14 21L21 17V11Z',
  }
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true">
      {theme === 'gpt' ? (
        Array.from({ length: 6 }, (_, i) => (
          <ellipse
            key={i}
            transform={`rotate(${60 * i} 14 14)`}
            cx="14"
            cy="8.7"
            rx="5.5"
            ry="6.8"
            stroke="currentColor"
            fill="none"
            strokeWidth="1.65"
          />
        ))
      ) : theme === 'claude' ? (
        Array.from({ length: 12 }, (_, i) => (
          <path
            key={i}
            fill="currentColor"
            transform={`rotate(${30 * i} 14 14)`}
            d="M12.4 1h3.2l-1 13h-1.2Z"
          />
        ))
      ) : (
        <path fill="currentColor" fillRule="evenodd" d={paths[theme]} />
      )}
    </svg>
  )
}
function PlanCard({
  p,
  money,
  single,
  onClick,
}: {
  p: Plan
  money: Money
  single: boolean
  onClick: () => void
}) {
  const { pct } = p,
    amount = p.remaining === null ? '不限额' : money(p.remaining),
    prefix = amount.match(/^[^\d<]+(?=\d)/)?.[0] ?? ''
  const limit = p.limit > 0 ? money(p.limit) : '不限额'
  return (
    <button
      className={'pass' + (pct !== null && pct < 10 ? ' low' : '')}
      data-theme={p.theme}
      style={vars({ '--tone': p.color })}
      onClick={onClick}
      aria-label={`${p.name}套餐，剩余 ${amount}，查看详情`}
    >
      <span className="passBody">
        <span className="row brand">
          <Mark theme={p.theme} />
          {p.name}
          <span className="cycle">{p.cycle}</span>
        </span>
        <span className="credit" style={{ overflowWrap: 'anywhere' }}>
          <span className="currency">{prefix}</span>
          <NumberParts value={amount.slice(prefix.length)} />
          {p.limit > 0 && <span className="cap"> / {limit}</span>}
        </span>
        <span className="passInfo">
          {p.period}已用 <b>{money(p.used)}</b>
          <i />
          <span className="resetTime">
            <Icon name="clock" />
            {p.reset}
          </span>
        </span>
      </span>
      {single && (
        <span className="singleMore">
          <span>
            {p.period}已用<b>{money(p.used)}</b>
          </span>
          <span>
            {p.frequency}额度<b>{limit}</b>
          </span>
          <span>
            距离重置<b>{p.until}</b>
          </span>
        </span>
      )}
      <span className="dial">
        <svg
          viewBox="0 0 120 120"
          fill="none"
          strokeWidth="2.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          {Array.from({ length: 64 }, (_, i) => (
            <path
              key={i}
              transform={`rotate(${i * 5.625} 60 60)`}
              stroke={i < Math.round((pct ?? 100) * 0.64) ? 'currentColor' : 'var(--off)'}
              d={i % 8 ? 'M60 3v10' : 'M60 3v13'}
            />
          ))}
        </svg>
        <strong>
          {pct === null ? (
            '∞'
          ) : (
            <>
              {pct.toFixed(1)}
              <em>%</em>
            </>
          )}
        </strong>
        <small>{pct === 0 ? '已耗尽' : '剩余'}</small>
      </span>
    </button>
  )
}
function PlanDetail({
  p,
  now,
  user,
  money,
  close,
}: { p: Plan; close: () => void } & Omit<Props, 'sample'>) {
  const period = { start: align(now) - 6 * DAY, end: now }
  const usage = useQuery(windowQuery(user, period))
  const full = usage.data?.complete ? usage.data.rows : null
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = period.start + i * DAY,
      end = Math.min(date + DAY - 1, now)
    const amount =
      full && (!p.start || p.start <= end) ? subscriptionUsage(full, p.id, date, end) : null
    return { date, amount }
  })
  const max = p.limit || Math.max(1, ...days.map((d) => d.amount ?? 0))
  return (
    <Dialog title={p.name + ' 模型套餐'} close={close}>
      <Datum label={p.period + '剩余额度'}>
        {p.remaining === null ? '不限额' : `${money(p.remaining)} / ${money(p.limit)}`}
      </Datum>
      <Datum label="下次重置">{p.next ? dateTime(p.next) : p.until}</Datum>
      <h3>近 7 日消耗</h3>
      {days.map(({ date, amount }, i) => (
        <div className="rank" key={date} style={{ gridTemplateColumns: 'auto minmax(0,1fr) auto' }}>
          <span>{i === 6 ? '今天' : dateTime(date).slice(5, 10)}</span>
          <div className="track">
            <div
              style={{ width: `${Math.min(100, (100 * (amount ?? 0)) / max)}%`, background: p.color }}
            />
          </div>
          <b>{usage.isPending ? '…' : money(amount)}</b>
        </div>
      ))}
      {usage.isError ? (
        <button className="plain" onClick={() => usage.refetch()}>
          七日明细读取失败，重试
        </button>
      ) : (
        !usage.isPending &&
        days.some((d) => d.amount === null) && (
          <small>— 表示明细未完整覆盖该日或缺少订阅实例归属。</small>
        )
      )}
      <small>同一套餐下的密钥共享额度。此处展示当前状态，不随概览筛选变化。</small>
    </Dialog>
  )
}
export default function Plans({ now, user, money, sample }: Props) {
  const subscriptions = useQuery({
    queryKey: ['usage', 'subscriptions', user],
    queryFn: async ({ signal }) => {
      const result = object(await api<unknown>('/api/subscription/self', { signal }))
      if (!Array.isArray(result.subscriptions)) throw new Error('订阅列表格式异常')
      return result.subscriptions.map(getSubscription)
    },
    staleTime: 0,
    refetchInterval: 60000,
  })
  const plans = useQuery({
    queryKey: ['usage', 'plans', user],
    enabled: !!subscriptions.data?.length,
    queryFn: async ({ signal }) => {
      const list = await api<unknown>('/api/subscription/plans', { signal })
      if (!Array.isArray(list)) throw new Error('套餐信息不可用')
      return list.map(getPlan)
    },
    staleTime: 300000,
  })
  const cards = (subscriptions.data ?? [])
    .filter(
      (s) =>
        (!s.status || s.status === 'active') && (!s.end || s.end > now) && (!s.start || s.start <= now),
    )
    .map((s) =>
      describe(
        s,
        plans.data?.find((p) => p.id === s.plan),
        now,
        sample,
      ),
    )
  const ref = useRef<HTMLElement>(null),
    deck = useRef<HTMLDivElement>(null)
  const { box, open, close } = useHoverPanel(ref)
  const [selected, select] = useState<number | null>(null)
  const current = cards.find((s) => s.id === selected),
    n = cards.length,
    stack = n > 3
  useLayoutEffect(() => {
    if (box)
      animate(
        deck.current,
        [
          { clipPath: `inset(0 0 calc(100% - ${box.height + 8}px) 0 round 16px)` },
          { clipPath: 'inset(-48px round 16px)' },
        ],
        260,
      )
    else if (deck.current) deck.current.scrollTop = 0
  }, [box])
  if (subscriptions.isError)
    return (
      <button className="plain" onClick={() => subscriptions.refetch()}>
        订阅状态加载失败，重试
      </button>
    )
  if (!n) return null
  const card = (p: Plan) => (
    <PlanCard
      key={p.id}
      p={p}
      single={n === 1}
      money={money}
      onClick={() => {
        close()
        select(p.id)
      }}
    />
  )
  return (
    <>
      <section
        ref={ref}
        className={`shelf${stack ? ' stacked' : ''}${n === 4 ? ' justOne' : ''}${box && stack ? ' open' : ''}`}
        aria-label="订阅套餐"
        style={vars({
          '--edge1': cards[3]?.color ?? '',
          '--edge2': cards[4]?.color ?? '',
          ...(box && stack
            ? { height: `${box.height}px`, '--folded': box.height + 'px', '--room': box.room + 'px' }
            : {}),
        })}
        onPointerOver={(e) => {
          if (stack && (e.target as Element).closest('.pass')) open(e.pointerType)
        }}
        onPointerMove={(e) => {
          if (stack && (e.movementX || e.movementY) && (e.target as Element).closest('.pass'))
            open(e.pointerType)
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch') close()
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) close()
        }}
      >
        <div className="deck" id="allSubscriptions" ref={deck}>
          <div className="wallet" style={vars({ '--cols': Math.min(3, n) })}>
            {cards.slice(0, 3).map(card)}
            {stack && (
              <button
                className="deckCount"
                aria-label={`全部 ${n} 个套餐`}
                aria-expanded={!!box}
                aria-controls="allSubscriptions"
                onClick={() => (box ? close() : open())}
                title="展开或收起套餐"
              >
                <Icon name="down" />
              </button>
            )}
          </div>
          {stack && (
            <div className="wallet supplement" style={vars({ '--cols': Math.min(3, n - 3) })}>
              {cards.slice(3).map(card)}
            </div>
          )}
        </div>
      </section>
      {current && (
        <PlanDetail p={current} user={user} now={now} money={money} close={() => select(null)} />
      )}
    </>
  )
}
