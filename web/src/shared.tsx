import { request, type User } from './auth/session'
import { icons } from './icons'
export { request }

export type Page = 'usage' | 'models' | 'keys'
export interface Filters {
  start?: number
  end?: number
  tokenId?: number
  model?: string
  tutorial?: boolean
}
export interface PageProps {
  user: User
  now: number
  filters: Filters
  navigate: (page: Page, filters?: Filters) => void
  config: { name: string; gateway: string; legacy: string; links: Record<string, string> }
  status: Record<string, unknown>
}
export function Icon({ name, className = 'ic' }: { name: string; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  )
}
export function toast(message: string) {
  window.dispatchEvent(new CustomEvent('bgd:toast', { detail: message }))
}
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return (await request<{ data: T }>(path, init)).data
}
export const DAY = 86400
export function dayStart(t: number) {
  return Math.floor((t + 28800) / DAY) * DAY - 28800
}
export function dateTime(t: number) {
  return new Date((t + 28800) * 1000).toISOString().slice(0, 19).replace('T', ' ')
}
