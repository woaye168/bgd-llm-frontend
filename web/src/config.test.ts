import { describe, expect, it } from 'vitest'
import { readConfig } from './config'
const origin = 'https://work.example'
describe('runtime public settings', () => {
  it('keeps the public gateway separate from the official console', () => {
    expect(readConfig({ legacy: 'https://old.example/console/', token: 'not public' }, origin)).toEqual(
      {
        name: 'BGD-LLM',
        legacy: 'https://old.example/console',
        gateway: origin,
        links: {},
      },
    )
  })
  it('does not allow a redirect loop or executable links', () => {
    for (const legacy of [
      origin,
      'javascript:alert(1)',
      'https://user@example.com',
      'http://site.example',
    ])
      expect(() => readConfig({ legacy }, origin)).toThrow()
    expect(() => readConfig({ links: { DSH: 'data:text/html,hi' } }, origin)).toThrow()
  })
})
