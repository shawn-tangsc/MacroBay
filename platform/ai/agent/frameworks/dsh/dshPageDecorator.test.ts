import { describe, expect, it, vi } from 'vitest'

import { DSH_PROBE_PREFIX } from './dshMenu'
import { applyDshPageDecorator, clearLoopbackCookies, sanitizeUrlForLog } from './dshPageDecorator'

function fakeContents() {
  const handlers = new Map<string, Array<(...args: never[]) => void>>()
  const completed: Array<(details: { statusCode: number; url: string }) => void> = []
  return {
    handlers,
    webContents: {
      setBackgroundThrottling: vi.fn(),
      on: vi.fn((event: string, handler: (...args: never[]) => void) => {
        handlers.set(event, [...(handlers.get(event) ?? []), handler])
      }),
      insertCSS: vi.fn(async (_css: string, _opts?: unknown) => 'css-key'),
      removeInsertedCSS: vi.fn(async () => undefined),
      executeJavaScript: vi.fn(async (_code: string) => ({ title: 'DSH', htmlLength: 10, text: 'ok' })),
      getURL: () => 'http://127.0.0.1:5000/?token=t',
      getZoomFactor: () => 1,
      capturePage: vi.fn(async () => ({ toPNG: () => Buffer.from('png') })),
      session: {
        webRequest: {
          onCompleted: (_filter: unknown, handler: (details: { statusCode: number; url: string }) => void) => {
            completed.push(handler)
          }
        }
      }
    },
    completed
  }
}

describe('DSH 独立窗口页面装饰', () => {
  it('url 日志脱敏；只清回环 cookie', async () => {
    expect(sanitizeUrlForLog('http://127.0.0.1:62648/?token=abc')).toBe('http://127.0.0.1:62648/')
    const removed: string[] = []
    const jars: Record<string, Array<{ name: string; domain?: string; path?: string }>> = {
      '127.0.0.1': [{ name: 'a', domain: '127.0.0.1', path: '/' }],
      localhost: [{ name: 'b', domain: 'localhost', path: '/' }],
      'www.okx.com': [{ name: 'okx-login', domain: 'www.okx.com', path: '/' }]
    }
    const session = {
      cookies: {
        get: async ({ domain }: { domain: string }) => jars[domain] ?? [],
        remove: async (url: string, name: string) => {
          if (url.includes('okx')) throw new Error('should not touch')
          removed.push(`${url}|${name}`)
        }
      }
    }
    const count = await clearLoopbackCookies({ session })
    expect(count).toBe(2)
    expect(removed.some((r) => r.includes('okx'))).toBe(false)
  })

  it('did-finish-load 注入 CSS 与探针；431 日志带脱敏 url', async () => {
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const fake = fakeContents()
    applyDshPageDecorator({
      contents: fake.webContents as never,
      log: (event, fields) => events.push({ event, fields })
    })
    for (const handler of fake.handlers.get('did-finish-load') ?? []) (handler as () => void)()
    expect(fake.webContents.insertCSS).toHaveBeenCalled()
    const probes = fake.webContents.executeJavaScript.mock.calls.map((call) => String(call[0]))
    expect(probes.some((p) => p.includes(DSH_PROBE_PREFIX))).toBe(true)
    fake.completed[0]!({ statusCode: 431, url: 'http://127.0.0.1:5000/?token=secret' })
    const bad = events.find((e) => e.event === 'load-http-431')
    expect(bad?.fields).toMatchObject({ status: 431, url: 'http://127.0.0.1:5000/' })
    expect(JSON.stringify(events)).not.toContain('token=secret')
  })
})
