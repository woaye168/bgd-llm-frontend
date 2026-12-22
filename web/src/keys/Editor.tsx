import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { dateTime, DAY, Icon, type PageProps } from '../shared'
import { type Draft, type KeyMeta, validateName } from './domain'
import { reducedMotion } from './Guide'
import { useGroupModels } from './service'

type User = PageProps['user']
type DialogProps = { busy: boolean; close: () => void; error: string }

export function Dialog({
  title,
  children,
  editor,
  close,
  error,
  busy,
}: DialogProps & {
  title: string
  children: ReactNode
  editor?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector('input')?.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={editor ? 'kEditor' : ''}
      aria-labelledby="keyTitle"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) close()
      }}
      onClick={(event) => {
        if (busy || event.target !== event.currentTarget) return
        const r = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < r.left ||
          event.clientX > r.right ||
          event.clientY < r.top ||
          event.clientY > r.bottom
        )
          close()
      }}
    >
      <div className="between">
        <h2 id="keyTitle">{title}</h2>
        <button className="plain" aria-label="关闭" disabled={busy} onClick={close}>
          <Icon name="x" />
        </button>
      </div>
      <div className="stack" aria-busy={busy}>
        {children}
        {error && (
          <small role="alert" className="danger" id="keyError">
            {error}
          </small>
        )}
      </div>
    </dialog>
  )
}

export function Segments({
  label,
  values,
  selected,
  set,
  disabled = false,
}: {
  label: string
  values: string[]
  selected: number
  set: (i: number) => void
  disabled?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const previous = useRef(selected)
  useLayoutEffect(() => {
    const bar = ref.current!
    const from = bar.children[previous.current] as HTMLElement | undefined
    const to = bar.children[selected] as HTMLElement | undefined
    previous.current = selected
    if (!from || !to || from === to || reducedMotion()) return
    const runner = document.createElement('span')
    runner.className = 'runner'
    const box = (item: HTMLElement) => ({
      left: item.offsetLeft + 'px',
      top: item.offsetTop + 'px',
      width: item.offsetWidth + 'px',
      height: item.offsetHeight + 'px',
    })
    bar.append(runner)
    bar.classList.add('moving')
    const clean = () => {
      runner.remove()
      bar.classList.remove('moving')
    }
    const motion = runner.animate([box(from), box(to)], { duration: 180, easing: 'ease-out' })
    motion.onfinish = clean
    return () => {
      motion.cancel()
      clean()
    }
  }, [selected])
  return (
    <div ref={ref} className="segments" role="group" aria-label={label}>
      {values.map((value, i) => (
        <button
          type="button"
          disabled={disabled}
          key={i}
          aria-pressed={selected === i}
          onClick={() => set(i)}
        >
          {value}
        </button>
      ))}
    </div>
  )
}

export const groupLabel = (group: string, own: string) =>
  group === 'auto' ? '自动分组' : group || own || '默认分组'

function GroupOption({
  user,
  token,
  group,
  choose,
}: {
  user: User
  token: KeyMeta
  group: string
  choose: (g: string) => void
}) {
  const models = useGroupModels(user.id, user.group, group, token)
  const selected = (token.group || user.group) === group
  return (
    <button className="plain" aria-pressed={selected} onClick={() => choose(group)}>
      <span style={{ overflowWrap: 'anywhere' }}>
        <b>{groupLabel(group, user.group)}</b>
        <small>
          {models.isError
            ? '模型加载失败'
            : models.isPending
              ? '加载中…'
              : models.data.join(' · ') || '暂无可用模型'}
        </small>
      </span>
      {selected && <Icon name="check" />}
    </button>
  )
}

export function QuickGroup({
  user,
  groups,
  anchor,
  token,
  choose,
  close,
}: {
  user: User
  groups: string[]
  anchor: HTMLElement
  token: KeyMeta
  choose: (group: string) => void
  close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = ref.current!
    // A fast filter change can still be settling from the previous page's smooth scroll.
    // Freeze it at the user's new selection. Ignore its queued, same-position scroll event.
    window.scrollTo({ top: window.scrollY, behavior: 'instant' })
    const initialY = window.scrollY
    function position() {
      const r = anchor.getBoundingClientRect()
      menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 10)) + 'px'
      menu.style.top =
        Math.max(
          6,
          r.bottom + menu.offsetHeight + 8 > innerHeight ? r.top - menu.offsetHeight - 5 : r.bottom + 5,
        ) + 'px'
    }
    menu.showPopover()
    position()
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    menu.querySelector('button')?.focus({ preventScroll: true })
    const hide = (event: Event) => {
      if (event.target === menu || (event.type === 'scroll' && initialY === window.scrollY)) return
      menu.hidePopover()
    }
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
      if (menu.matches(':popover-open')) menu.hidePopover()
    }
  }, [anchor])
  return (
    <div
      id="quickGroup"
      ref={ref}
      popover="auto"
      role="group"
      aria-label="切换分组"
      onToggle={(e) => {
        if (e.newState === 'closed') close()
      }}
    >
      {groups.map((group) => (
        <GroupOption key={group} {...{ group, user, token, choose }} />
      ))}
    </div>
  )
}

type EditorProps = DialogProps & {
  user: User
  keys: KeyMeta[]
  token?: KeyMeta
  now: number
  groups: string[]
  save: (draft: Draft) => void
}

export function Editor({ user, keys, token, now, groups, save, ...dialog }: EditorProps) {
  const [name, setName] = useState(token?.name ?? '')
  const [group, setGroup] = useState(
    token?.group ?? (groups.includes(user.group) ? user.group : (groups[0] ?? '')),
  )
  const [days, setDays] = useState(token && token.expired_time !== -1 ? -1 : 0)
  const [error, setError] = useState('')
  const [baseTime] = useState(now)
  const nameInput = useRef<HTMLInputElement>(null)
  const [confirmed, setConfirmed] = useState(false)
  const busy = dialog.busy
  const options = token && token.expired_time !== -1 ? [-1, 0, 7, 30, 90] : [0, 7, 30, 90]
  const expires = days === -1 ? token!.expired_time : days ? baseTime + days * DAY : -1
  const models = useGroupModels(user.id, user.group, group, token)
  const clearsAuto =
    token?.group === 'auto' && group !== 'auto' && !!(token.cross_group_retry || token.auto_groups?.length)
  const choices = token && !groups.includes(token.group || user.group) ? [token.group, ...groups] : groups
  const nick = (user.username || user.display_name).split('@')[0].slice(0, 12)
  const hints = ['dsh-gpt', 'astrlink', 'zhiyu-docs'].map((v) => `${nick}-${v}`)
  useEffect(() => {
    setConfirmed(false)
  }, [group])
  function submit() {
    if (busy) return
    const value = name.trim()
    const reason = validateName(value, keys, token?.id)
    if (reason) {
      setError(reason)
      nameInput.current?.focus()
      return
    }
    if (group !== token?.group && !groups.includes(group)) {
      setError('请选择可用分组。')
      return
    }
    if (clearsAuto && !confirmed) {
      setConfirmed(true)
      return
    }
    setError('')
    save({ name: value, group, expired_time: expires })
  }
  return (
    <Dialog {...dialog} error={error || dialog.error} title={token ? '编辑密钥' : '创建密钥'} editor>
      <div className="kField">
        <label htmlFor="keyName">密钥名称</label>
        <input
          id="keyName"
          ref={nameInput}
          maxLength={Math.max(32, token?.name.length ?? 0)}
          autoComplete="off"
          disabled={busy}
          placeholder={`例如 ${hints[0]}`}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <small>推荐：昵称-工具名-用途（可省略用途）</small>
        <div className="row wrap kSuggest">
          {hints.map((value) => (
            <button
              key={value}
              className="plain"
              disabled={busy}
              onClick={() => {
                setName(value)
                nameInput.current?.focus()
                setError('')
              }}
            >
              {value}
            </button>
          ))}
        </div>
      </div>
      <div className="kField">
        <b>使用分组</b>
        <div id="formGroups">
          <Segments
            label="使用分组"
            values={choices.map((g) => groupLabel(g, user.group))}
            disabled={busy}
            selected={choices.indexOf(group || user.group)}
            set={(i) => setGroup(choices[i])}
          />
        </div>
        <div id="groupPreview" aria-live="polite">
          {models.isError ? (
            <small>模型不可用，请稍后再试。</small>
          ) : models.isPending ? (
            <small>正在加载模型…</small>
          ) : (
            <>
              <b>可用模型 · {models.data.length}</b>
              <div className="kModelSet">
                {models.data.map((id) => (
                  <span key={id} style={{ overflowWrap: 'anywhere' }}>
                    {id}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="kField">
        <b>有效期</b>
        <div id="formExpiry">
          <Segments
            label="有效期"
            disabled={busy}
            values={options.map((n) => (n < 0 ? '保持原期限' : n ? `${n} 天` : '长期有效'))}
            selected={options.indexOf(days)}
            set={(i) => setDays(options[i])}
          />
        </div>
        <small id="expiresAt">
          {expires === -1 ? '长期有效，可随时禁用或删除。' : `${dateTime(expires)} 到期`}
        </small>
      </div>
      {clearsAuto && (
        <small role="alert" className="danger">
          切离自动分组将清空自动组列表及跨组重试设置。
        </small>
      )}
      <div className="row kEnd">
        <button onClick={dialog.close} disabled={busy}>
          取消
        </button>
        <button onClick={submit} className="primary" disabled={busy}>
          {busy ? '提交中…' : confirmed && clearsAuto ? '确认清空并保存' : token ? '保存修改' : '创建密钥'}
        </button>
      </div>
    </Dialog>
  )
}
