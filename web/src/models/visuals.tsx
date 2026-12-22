import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { Icon, toast } from '../shared'
import type { Model, Person } from './domain'

export const tone = (model: Model) => ({ '--tone': model.tone }) as CSSProperties
export function Emblem({ model }: { model: Model }) {
  return (
    <span aria-hidden="true" className="mGlyph" style={tone(model)}>
      {model.icon ? (
        <img className={model.icon.mono ? 'monoLogo' : ''} src={model.icon.src} alt="" />
      ) : (
        Array.from(model.name)[0]?.toUpperCase()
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
