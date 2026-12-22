import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { Icon, toast, type PageProps } from '../shared'
import { connections, gatewayRoot, stateOf, type KeyMeta } from './domain'
import { useGroupModels } from './service'

const tools = [
  [
    'DSH',
    'DeepSeek Harness · AI 编程助手',
    'https://www.deepseek.com/harness/',
    '#426ef2',
    'M4 6h16v12H4zM8 10l2 2-2 2m5 0h3',
  ],
  [
    'AstrLink',
    '连接编程工具与模型的本地网关',
    'https://astrlink.com/',
    '#8854e6',
    'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3ZM19 3v4m-2-2h4',
  ],
  ['知屿', '本地文档知识库与 AI 问答', '', '#0a9986', ''],
  [
    'BGD-NET',
    '工作室网络加速 · 基于 Xboard',
    '',
    '#397dc7',
    'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18Z',
  ],
  [
    'Clash Verge',
    '桌面网络代理客户端',
    'https://github.com/clash-verge-rev/clash-verge-rev',
    '#63738e',
    'M4 5l8 15 8-15M9 5l3 6 3-6',
  ],
] as const
const article = 'Unhobbling Agent Harnesses'
const external = { target: '_blank', rel: 'noopener noreferrer' }

export function reducedMotion() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches
}
export function jumpGuide() {
  const el = document.getElementById('keyGuide')
  el?.scrollIntoView({ behavior: reducedMotion() ? 'instant' : 'smooth', block: 'start' })
  el?.focus({ preventScroll: true })
}
function jumpAddress() {
  const el = document.getElementById('addressBar')
  window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' })
  el?.querySelector<HTMLButtonElement>('.conn')?.focus({ preventScroll: true })
  if (!reducedMotion())
    el?.animate([{ boxShadow: 'none' }, { boxShadow: '0 0 0 3px var(--blue)' }, { boxShadow: 'none' }], 1150)
}
async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast('已复制到剪贴板')
    return true
  } catch {
    toast('复制失败，请允许浏览器访问剪贴板。')
    return false
  }
}

function Connection({ root, label, suffix }: { root: string; label: string; suffix: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    if (root && (await copyText(root + suffix))) {
      clearTimeout(timer.current)
      setCopied(true)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    }
  }
  return (
    <button
      className={`plain conn${copied ? ' copied' : ''}`}
      onClick={copy}
      disabled={!root}
      aria-label={`复制 ${label} 的 API Base URL`}
      title={root ? '点击复制 ' + root + suffix : '网关地址不可用'}
    >
      <span className="connLabel">{label}</span>
      <code>
        {root || '地址未配置'}
        <b>{root && suffix}</b>
      </code>
      <span className="connIcon">
        <Icon name={copied ? 'check' : 'copy'} />
        <span>{copied ? '已复制' : '复制'}</span>
      </span>
    </button>
  )
}

export function AddressBar({ gateway }: { gateway: string }) {
  const root = gatewayRoot(gateway)
  return (
    <section id="addressBar" className="card" aria-label="API Base URL">
      <h2>
        <svg
          aria-hidden="true"
          className="ic"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="2"
        >
          <path d="M10 14l4-4M8 10l-3 3a4.3 4.3 0 0 0 6 6l3-3m2-2 3-3a4.3 4.3 0 0 0-6-6l-3 3" />
        </svg>
        API Base URL
        <button className="plain blue kJump" onClick={jumpGuide}>
          <Icon name="book" />
          教程
        </button>
      </h2>
      {connections.map(([label, suffix]) => (
        <Connection key={label} {...{ root, label, suffix }} />
      ))}
    </section>
  )
}

type GuideProps = Pick<PageProps, 'user' | 'navigate' | 'now' | 'config'> & {
  token?: KeyMeta
  clear: () => void
  create: () => void
  analyze: () => void
}

function Chosen({
  token,
  user,
  now,
  clear,
  navigate,
}: Pick<GuideProps, 'user' | 'now' | 'clear' | 'navigate'> & { token: KeyMeta }) {
  const models = useGroupModels(user.id, user.group, token.group, token)
  const state = stateOf(token, now)
  return (
    <>
      <div className="kActiveName">
        <b title={token.name}>{token.name}</b>
        <button aria-label="取消选中密钥" className="plain" onClick={clear}>
          <Icon name="x" />
        </button>
      </div>
      {state === '已启用' ? (
        <>
          <small>
            将密钥粘贴到 API Key，
            <button className="plain blue" onClick={jumpAddress}>
              按接口选地址 <Icon name="arrow" />
            </button>
          </small>
          <div className="kPickTitle">{token.group || user.group} · 点击复制模型 ID</div>
          <div className="kModelSet">
            {models.isError
              ? '模型加载失败'
              : models.isPending
                ? '正在加载模型…'
                : models.data.length
                  ? models.data.map((id) => (
                      <button key={id} onClick={() => copyText(id)}>
                        {id}
                      </button>
                    ))
                  : '暂无可用模型'}
          </div>
          <button className="plain blue" onClick={() => navigate('models', { tokenId: token.id })}>
            查看兼容接口 <Icon name="arrow" />
          </button>
        </>
      ) : (
        <p>这把密钥{state}。恢复可用后再接入客户端。</p>
      )}
    </>
  )
}

export function Guide({ user, navigate, now, config, token, clear, create, analyze }: GuideProps) {
  const models = () =>
    navigate('models', token && stateOf(token, now) === '已启用' ? { tokenId: token.id } : {})
  const lessons = [
    [
      '创建第一把密钥',
      '每个工具单独建一把。用「昵称-工具-用途」命名，选好分组和有效期，再核对组内模型。密钥只保存在客户端，不要发到聊天里。',
      create,
      '创建密钥',
    ],
    [
      '选择兼容的模型和接口',
      '先复制密钥，再按客户端要求筛选接口。点击模型名复制完整 ID，保留大小写。客户端若自动补全 /v1，不要重复填写。',
      models,
      '查看模型',
    ],
    [
      '查看套餐额度与重置时间',
      '概览顶部展示套餐剩余额度和重置时间。点击套餐可查近 7 天消耗；切换统计时段不会改变当前额度。',
      () => navigate('usage'),
      '查看概览',
    ],
    [
      '按工具分析用量和缓存',
      '点击左侧的 Token 数字，直接查看该密钥在所选时段的记录。概览图表支持拖动框选、双击返回。缓存命中率 = 命中缓存的 Token 总量 ÷ 已上报缓存数据的输入 Token 总量。未上报的请求不计入，暂无数据时显示 —。',
      analyze,
      '分析用量',
    ],
    [
      '调用失败怎么排查？',
      '检查密钥是否启用、是否到期，再核对地址、分组、模型 ID、接口和套餐余额。仍有问题时，只提供时间、模型名和脱敏报错，不要发送完整密钥。',
      models,
      '检查模型',
    ],
  ] as const
  const reading = config.links[article] || 'https://claude.dev/blog/unhobbling-agent-harnesses/'
  return (
    <aside className="kGuides" aria-label="使用教程和推荐资源">
      <section className="card kLearn">
        <h2 className="row">
          <Icon name="book" />
          使用教程
        </h2>
        <div id="keyGuide" tabIndex={-1} aria-live="polite">
          {token ? (
            <Chosen {...{ user, token, now, clear, navigate }} />
          ) : (
            <>
              <b>接入客户端</b>
              <div>
                <span>1</span>复制密钥，粘贴到 API Key。
              </div>
              <div>
                <span>2</span>按接口
                <button className="plain blue" onClick={jumpAddress}>
                  复制对应地址
                </button>
                ，填入 Base URL。
              </div>
              <div>
                <span>3</span>选择同组模型，填入完整模型 ID。
              </div>
            </>
          )}
        </div>
        {lessons.map(([title, text, action, label]) => (
          <details name="kLesson" key={title}>
            <summary>
              {title}
              <Icon name="down" />
            </summary>
            <div>
              {text}
              <button className="plain blue" onClick={action}>
                {label}
                <Icon name="arrow" />
              </button>
            </div>
          </details>
        ))}
      </section>
      <section className="card kResources">
        <h2 className="row">
          <Icon name="kTools" />
          推荐工具
        </h2>
        {tools.map(([name, desc, fallback, tone, path]) => {
          const url = config.links[name] || fallback
          const item = (
            <>
              <i style={{ '--tone': tone } as CSSProperties}>
                {path ? (
                  <svg
                    className="ic"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d={path} />
                  </svg>
                ) : (
                  <Icon name="book" />
                )}
              </i>
              <span>
                <b>{name}</b>
                <small>{desc}</small>
              </span>
            </>
          )
          return url ? (
            <a className="kTool" href={url} key={name} {...external}>
              {item}
              <Icon name="out" />
            </a>
          ) : (
            <div className="kTool" key={name}>
              {item}
            </div>
          )
        })}
        <a className="kRead" href={reading} {...external}>
          <span>
            推荐阅读 <small>{new URL(reading).hostname}</small>
            <Icon name="out" />
          </span>
          <b>{article}</b>
        </a>
      </section>
    </aside>
  )
}
