import { describe, expect, it } from 'vitest'

import { XBloggerWhitelistError } from '../contracts/xBloggerWhitelist'
import { createXBloggerAccountResolver } from './xBloggerAccountResolver'

const BASE = 'https://api.fxtwitter.com/2'

function body(results: readonly unknown[]): string {
  return JSON.stringify({ code: 200, results })
}

function author(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { id: '705564530936418304', screen_name: 'thankUcrypto', name: '熬鹰资本', ...overrides }
}

function resolver(fetchText: (url: string) => Promise<string>, apiBaseUrl = BASE) {
  const calls: string[] = []
  const resolve = createXBloggerAccountResolver({
    fetchText: async (url, sourceId) => {
      expect(sourceId).toBe('x-bloggers')
      calls.push(url)
      return await fetchText(url)
    },
    apiBaseUrl: () => apiBaseUrl
  })
  return { calls, resolve }
}

describe('X 用户名解析（只按需 2 个请求；not-found 与 unavailable 分开）', () => {
  it('先 /media 取 author.id/screen_name/name；成功返回 canonical handle/label，只发 1 个请求', async () => {
    const { calls, resolve } = resolver(async () => body([{ author: author() }]))
    await expect(resolve('  @thankUcrypto ')).resolves.toEqual({
      state: 'ok',
      account: { restId: '705564530936418304', handle: 'thankUcrypto', label: '熬鹰资本', tier: 'kol' }
    })
    expect(calls).toEqual([`${BASE}/profile/thankUcrypto/media?count=20`])
  })

  it('media 没有 author.id 时回退 /articles；最多 2 个请求', async () => {
    const { calls, resolve } = resolver(async (url) => {
      if (url.includes('/media')) return body([])
      return body([{ author: author({ screen_name: 'EmberCN', id: '1499656309565657089', name: 'EmberCN' }) }])
    })
    await expect(resolve('EmberCN')).resolves.toEqual({
      state: 'ok',
      account: { restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', tier: 'kol' }
    })
    expect(calls).toEqual([
      `${BASE}/profile/EmberCN/media?count=20`,
      `${BASE}/profile/EmberCN/articles?count=1`
    ])
  })

  it('明确 404（两个端点都 404）→ not-found；5xx/网络/响应无 author → unavailable；handle 指向别的账号 → not-found', async () => {
    const notFound = resolver(async () => { throw new Error('HTTP 404 while fetching x-bloggers.') })
    await expect(notFound.resolve('nobody')).resolves.toEqual({ state: 'not-found', code: 'not-found' })
    expect(notFound.calls).toHaveLength(2)

    const unavailable = resolver(async (url) => {
      if (url.includes('/media')) throw new Error('HTTP 503 while fetching x-bloggers.')
      throw new Error('HTTP 404 while fetching x-bloggers.')
    })
    await expect(unavailable.resolve('someone')).resolves.toMatchObject({ state: 'unavailable' })

    const noAuthor = resolver(async () => body([]))
    await expect(noAuthor.resolve('someone')).resolves.toMatchObject({ state: 'unavailable' })

    const mismatch = resolver(async () => body([{ author: author({ screen_name: 'other' }) }]))
    await expect(mismatch.resolve('thankUcrypto')).resolves.toEqual({ state: 'not-found', code: 'handle-mismatch' })

    const badJson = resolver(async () => 'not json')
    await expect(badJson.resolve('someone')).resolves.toMatchObject({ state: 'unavailable' })
  })

  it('非法 handle 抛 invalid-handle；缺 apiBaseUrl 返回 unavailable（不联网）', async () => {
    const { resolve } = resolver(async () => body([]))
    await expect(resolve('bad name')).rejects.toBeInstanceOf(XBloggerWhitelistError)
    const noBaseResolver = createXBloggerAccountResolver({
      fetchText: async () => body([]),
      apiBaseUrl: () => undefined
    })
    await expect(noBaseResolver('someone')).resolves.toEqual({ state: 'unavailable', code: 'api-base-url-unavailable' })
  })
})
