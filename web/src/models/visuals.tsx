import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { Icon, toast } from '../shared'
import type { Model, Person } from './domain'

export const tone = (model: Model) => ({ '--tone': model.tone }) as CSSProperties
const paths = new Map([
  ['deepseek', 'M2 5h12a9 9 0 1 1 0 18H2l4-5h8a4 4 0 0 0 0-8H6Zm1 7h11l-3 4H0Z'],
  ['kimi', 'M4 4H9V13L18 4H25L14 15L25 24H18L9 16V24H4Z'],
  ['minimax', 'M1 21V7h4l4 7 4-10h3l4 10 4-7h3v14h-4v-6l-3 6h-2l-4-10-4 10H8l-3-6v6Z'],
  ['gemini', 'M14 1Q15 13 27 14Q15 15 14 27Q13 15 1 14Q13 13 14 1Z'],
])
export function Emblem({ model }: { model: Model }) {
  const glyph = model.glyph
  return (
    <span
      aria-hidden="true"
      className={'mGlyph' + (glyph === 'model' ? ' moreGlyph' : '')}
      style={tone(model)}
    >
      {glyph === 'model' ? (
        <Icon name="model" />
      ) : (
        <svg viewBox="0 0 28 28">
          {glyph === 'gpt' ? (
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
          ) : glyph === 'claude' ? (
            Array.from({ length: 12 }, (_, i) => (
              <path
                key={i}
                transform={`rotate(${30 * i} 14 14)`}
                fill="currentColor"
                d="M12.4 1h3.2l-1 13h-1.2Z"
              />
            ))
          ) : (
            <path fill="currentColor" d={paths.get(glyph)} />
          )}
        </svg>
      )}
    </span>
  )
}
const faceColors = [
  '#3572cb',
  '#078770',
  '#8453b8',
  '#b45b2b',
  '#c34d7e',
  '#4166af',
  '#37824c',
  '#9b6a3a',
  '#7160ce',
]
export function Face({ person }: { person: Person }) {
  const { id, name } = person
  return (
    <span
      className="mFace"
      aria-hidden="true"
      style={{ '--face': faceColors[id % faceColors.length] } as CSSProperties}
    >
      {/^[a-z]/i.test(name) ? name[0].toUpperCase() : Array.from(name).at(-1)}
    </span>
  )
}
export const Dot = ({ model }: { model: Model }) => (
  <i className="mDot" style={{ background: model.tone }} />
)
export function motion() {
  return !matchMedia('(prefers-reduced-motion: reduce)').matches
}
export async function copy(text: string, onSuccess?: () => void) {
  try {
    await navigator.clipboard.writeText(text)
    onSuccess?.()
    toast('已复制到剪贴板')
  } catch {
    window.prompt('请手动复制', text)
  }
}

export function Drawer({
  title,
  children,
  onClose,
}: {
  title: ReactNode
  children: ReactNode
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!,
      previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.showModal()
    if (motion())
      dialog.animate(
        [
          { opacity: 0.5, transform: 'translateX(34px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 230, easing: 'ease-out' },
      )
    return () => {
      dialog.close()
      document.body.style.overflow = previous
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="drawer mDrawer"
      aria-labelledby="mDrawerTitle"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (
          event.target === event.currentTarget &&
          event.clientX < event.currentTarget.getBoundingClientRect().left
        )
          onClose()
      }}
    >
      <div className="between">
        <h2 id="mDrawerTitle">
          <span className="row">{title}</span>
        </h2>
        <button className="plain" onClick={onClose} aria-label="关闭">
          <Icon name="x" />
        </button>
      </div>
      <div className="stack">{children}</div>
    </dialog>
  )
}
