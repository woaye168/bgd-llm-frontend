import type { PageProps } from './shared'

function url(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  const address = new URL(value)
  if (
    address.username ||
    address.password ||
    !(
      address.protocol === 'https:' ||
      (address.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname))
    )
  ) {
    throw new Error('Invalid public URL')
  }
  return address.href.replace(/\/$/, '')
}

export function readConfig(input: unknown, origin: string): PageProps['config'] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid settings')
  const obj = input as Record<string, unknown>
  const links = Object.fromEntries(
    Object.entries(obj.links ?? {}).map(([key, value]) => [key, url(value)]),
  )
  const legacy = url(obj.legacy)
  if (legacy && new URL(legacy).origin === origin)
    throw new Error('Legacy site must have its own origin')
  return {
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'BGD-LLM',
    gateway: url(obj.gateway) || origin,
    legacy,
    links,
  }
}

export async function loadConfig() {
  const response = await fetch('/bgd-config.json', { cache: 'no-store', credentials: 'omit' })
  if (!response.ok) throw new Error('Settings unavailable')
  return readConfig(await response.json(), location.origin)
}
