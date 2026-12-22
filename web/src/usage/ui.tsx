import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Icon, toast } from '../shared'
export const vars = (v: Record<string, string | number>) => v as CSSProperties
export function animate(el: Element | null, keyframes: Keyframe[], duration = 185) {
  if (el?.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    el.animate(keyframes, { duration, easing: 'cubic-bezier(.19,.78,.24,1)' })
}
export function Dialog({
  title,
  children,
  className = '',
  close,
}: {
  title: string
  children: ReactNode
  className?: string
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const d = ref.current!
    d.showModal()
    if (className === 'largeChart') d.querySelector<HTMLElement>('.plot')?.focus()
    animate(
      d,
      [
        { opacity: 0.3, transform: className === 'drawer' ? 'translateX(48px)' : 'translateY(9px)' },
        { opacity: 1, transform: 'none' },
      ],
      250,
    )
    return () => d.close()
  }, [className])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={className}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          close()
      }}
    >
      {className === 'largeChart' ? (
        children
      ) : (
        <>
          <div className="between">
            <h2>{title}</h2>
            <button className="plain" aria-label="关闭" onClick={close}>
              <Icon name="x" />
            </button>
          </div>
          <div className="stack">{children}</div>
        </>
      )}
    </dialog>
  )
}
export function NumberParts({ value }: { value: string }) {
  const m = value.match(/^([\d,]+)(\.\d+)?(.*)$/)
  return m ? (
    <>
      {m[1]}
      <span className="decimal">{m[2]}</span>
      <em>{m[3]}</em>
    </>
  ) : (
    <>{value}</>
  )
}
export function Copy({
  value,
  label,
  inline = false,
}: {
  value: string
  label: string
  inline?: boolean
}) {
  const [done, setDone] = useState(false)
  const timer = useRef(0)
  useLayoutEffect(() => () => clearTimeout(timer.current), [])
  return (
    <button
      className={inline ? 'copy' : 'plain idBtn'}
      title={`复制${label}`}
      aria-label={`复制${label}`}
      onClick={async (e) => {
        e.stopPropagation()
        try {
          await navigator.clipboard.writeText(value)
          setDone(true)
          clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setDone(false), 1200)
        } catch {
          toast('复制失败，请手动复制')
        }
      }}
    >
      <Icon name={done ? 'check' : 'copy'} />
    </button>
  )
}
export function Datum({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="reqLine">
      <span className="muted">{label}</span>
      <span>{children}</span>
    </div>
  )
}
export function useHoverPanel(ref: RefObject<HTMLElement | null>) {
  const [box, setBox] = useState<{ height: number; room: number } | null>(null)
  const idle = useRef(0)
  useLayoutEffect(() => {
    const scroll = () => {
      idle.current = performance.now() + 155
      setBox(null)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBox(null)
    }
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setBox(null)
    }
    window.addEventListener('scroll', scroll, { passive: true })
    window.addEventListener('resize', scroll)
    document.addEventListener('keydown', esc)
    document.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('resize', scroll)
      document.removeEventListener('keydown', esc)
      document.removeEventListener('pointerdown', outside)
    }
  }, [ref])
  function open(pointer?: string) {
    if (!ref.current || box || pointer === 'touch' || (pointer && performance.now() < idle.current))
      return
    const r = ref.current.getBoundingClientRect()
    setBox({ height: r.height, room: Math.max(230, innerHeight - Math.max(r.top, 0) - 4) })
  }
  return { box, open, close: () => setBox(null) }
}
export type Ordering<K extends string> = { field: K; dir: 1 | -1 }
export function Sort<K extends string>({
  order,
  field,
  label,
  onChange,
  disabled = false,
}: {
  order: Ordering<K>
  field: K
  label: string
  onChange: (next: Ordering<K>) => void
  disabled?: boolean
}) {
  const active = order.field === field
  return (
    <button
      className={'sort' + (active ? ' sorted' : '')}
      disabled={disabled}
      title={disabled ? '当前范围无法全量排序，请缩短时间范围' : label + '排序'}
      onClick={() => onChange({ field, dir: active && order.dir === -1 ? 1 : -1 })}
    >
      {label}
      <span>{active ? (order.dir < 0 ? '↓' : '↑') : '↕'}</span>
    </button>
  )
}
