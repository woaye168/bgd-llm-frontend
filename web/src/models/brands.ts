// Only import local assets from a fixed allow-list. Metadata never supplies a URL.
const assets = import.meta.glob<string>(
  '/node_modules/@lobehub/icons-static-svg/icons/{openai,kimi,minimax,deepseek,anthropic,claude,gemini,qwen,zhipu,zai,grok,mistral,moonshot,doubao,google,baai,meta,hunyuan,xiaomimimo,stepfun,yi,cohere,nvidia,jina,perplexity,siliconcloud,stability,flux,baichuan,wenxin,microsoft}{,-color}.svg',
  { eager: true, query: '?url', import: 'default' },
)
export function modelIcon(...values: (string | undefined)[]) {
  for (const field of values) {
    const match = field
      ?.trim()
      .toLowerCase()
      .match(/^([a-z0-9]+)(?:[.-](color|mono))?$/)
    if (!match) continue
    const root = `/node_modules/@lobehub/icons-static-svg/icons/${match[1]}`
    const color = match[2] === 'color' && assets[`${root}-color.svg`]
    const src = color || assets[`${root}.svg`]
    if (src) return { src, mono: !color }
  }
}

const ink = 'var(--model-ink, #18181b)'
const families: [RegExp, string][] = [
  [/deep[-_ ]?seek/i, '#4d6bfe'],
  [/kimi|moonshot|(?:^|[^a-z0-9])k[23](?=$|[.\-\s_])/i, ink],
  [/openai|gpt|codex|(?:^|[^a-z0-9])o[134](?=$|[.\-\s_])/i, '#7956df'],
  [/mini[-_ ]?max|\babab/i, '#f54267'],
  [/claude|anthropic|sonnet|opus|haiku/i, '#d97757'],
  [/gemini|imagen|gemma|google/i, '#4285f4'],
  [/qwen|qvq|tongyi/i, '#615ced'],
  [/glm|zhipu|\bz\.ai\b/i, '#4169d8'],
  [/grok|\bxai\b/i, ink],
  [/mimo|xiaomi/i, '#ff6900'],
  [/doubao|seedance|seedream|\bseed[-\d]/i, '#287bee'],
  [/mistral|mixtral|codestral|devstral/i, '#f68b1f'],
  [/llama|\bmeta\b/i, '#0866ff'],
  [/hunyuan|\bhy3\b/i, '#2477ed'],
  [/ernie|wenxin/i, '#315efb'],
  [/stepfun|\bstep[-\d]/i, '#7857ec'],
  [/\byi(?:[-.\d]|$)|01-ai/i, '#18a890'],
  [/nemotron|nvidia/i, '#76a900'],
  [/perplexity|sonar/i, '#20808d'],
  [/bge|baai/i, '#75839b'],
  [/jina/i, '#ad52ba'],
  [/cohere|command-r/i, '#167c80'],
  [/nova|amazon|titan/i, '#e79622'],
  [/flux|black-forest/i, ink],
  [/stable-diffusion|sdxl|stability/i, '#9358d6'],
  [/microsoft|\bphi[-\d]/i, '#198ed4'],
  [/baichuan/i, '#16a6a0'],
  [/siliconflow|siliconcloud/i, '#7357e8'],
  [/volcengine/i, '#3271e7'],
  [/midjourney/i, ink],
]
export function modelTone(name: string, ...fallbacks: (string | undefined)[]) {
  for (const hint of [name.split('/').at(-1), name, ...fallbacks]) {
    const family = hint && families.find(([match]) => match.test(hint))
    if (family) return family[1]
  }
  return '#78839f'
}
