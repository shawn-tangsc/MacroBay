import { describe, expect, it, vi } from 'vitest'

import { createAnalysisWebEvidenceLookup } from './analysisWebEvidenceLookup'

/**
 * 装配那两行（用户 2026-12-06 23:3x，A 方案）：平台搜索口 → 冻结前取证用的 lookup。
 * 三条：只取身份三样；供应商没就绪不发请求；结果不超过上限。
 */
describe('取证 lookup 的装配', () => {
  const result = (url: string) => ({ title: `T ${url}`, url, content: 'body', publishedAt: '2026-12-06T14:00:00.000Z' })

  it('maps search results to identity only — url, title, published time, no content', async () => {
    const searchWeb = vi.fn(async () => ({ results: [result('https://a.gov/x'), result('https://b.gov/y')] }))
    const lookup = createAnalysisWebEvidenceLookup({ searchWeb: searchWeb as never })
    const pages = await lookup('美国 核心 PCE 官方 预期', new AbortController().signal)
    expect(pages).toEqual([
      { url: 'https://a.gov/x', title: 'T https://a.gov/x', publishedAt: '2026-12-06T14:00:00.000Z' },
      { url: 'https://b.gov/y', title: 'T https://b.gov/y', publishedAt: '2026-12-06T14:00:00.000Z' }
    ])
    expect(pages[0]).not.toHaveProperty('content')
  })

  it('does not call the provider at all when it is not ready', async () => {
    const searchWeb = vi.fn(async () => ({ results: [result('https://a.gov/x')] }))
    const lookup = createAnalysisWebEvidenceLookup({ searchWeb: searchWeb as never, isProviderReady: async () => false })
    expect(await lookup('q', new AbortController().signal)).toEqual([])
    expect(searchWeb).not.toHaveBeenCalled()
  })

  it('caps the number of pages it carries into the snapshot', async () => {
    const searchWeb = vi.fn(async () => ({ results: [result('https://1'), result('https://2'), result('https://3'), result('https://4')] }))
    const lookup = createAnalysisWebEvidenceLookup({ searchWeb: searchWeb as never, maxResults: 2 })
    expect(await lookup('q', new AbortController().signal)).toHaveLength(2)
  })
})
