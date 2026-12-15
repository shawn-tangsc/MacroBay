import type { WebSearchResponse, WebSearchSearchKeywordsRequest } from '@platform/ai/web-search'

import type { WebEvidenceLookup, WebEvidencePage } from './analysisWebEvidence'

/**
 * 宿主搜索口 → 冻结前取证用的 `lookup`（用户 2026-12-06 23:3x，A 方案的装配那两行）。
 *
 * 只做两件事：把查询词交给平台既有的 `searchWeb`，把结果裁成「URL + 标题 + 发布时间」。
 * **不读数字、不解析正文**——这一层只给事件身份，读数永远不进快照（校验只认快照里的数）。
 *
 * 供应商没就绪时不发请求（返回空）：读者没配搜索供应商，不该每次冻结都白等一次出网。
 */
export function createAnalysisWebEvidenceLookup(input: Readonly<{
  searchWeb: (request: WebSearchSearchKeywordsRequest) => Promise<Pick<WebSearchResponse, 'results'>>
  isProviderReady?: () => Promise<boolean>
  maxResults?: number
}>): WebEvidenceLookup {
  return async (query, signal) => {
    if (input.isProviderReady !== undefined && !(await input.isProviderReady())) return []
    const response = await input.searchWeb({ keywords: [query], ...(signal === undefined ? {} : { signal }) } as WebSearchSearchKeywordsRequest)
    const limit = input.maxResults ?? 3
    return response.results.slice(0, limit).map((result): WebEvidencePage => ({
      url: result.url,
      title: result.title,
      ...(result.publishedAt === undefined ? {} : { publishedAt: result.publishedAt })
    }))
  }
}
