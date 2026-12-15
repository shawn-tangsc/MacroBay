/**
 * **平台联网三条口的透传**（2026-12-15 从装配根抽出来）：供应商就绪判断、检索、正文抓取。
 *
 * 为什么单独一处：`bootstrap.ts` 顶在体积基线上（只减不增），而这三条每扩一次能力就要动；
 * 抽成一行调用，装配根只留「把 deps 交给它」。
 *
 * 规矩没变：**deps 没给就不带这个键**（不写 `undefined` 键），产品侧据此判「没接线」。
 */
import type {
  WebSearchFetchUrlsRequest,
  WebSearchResponse,
  WebSearchSearchKeywordsRequest
} from '@platform/ai/web-search'

/** 装配根能提供的三条口（全是可选的：没接就是「这一档没接线」）。 */
export type WebSearchHooksSource = Readonly<{
  isWebSearchProviderReady?: () => Promise<boolean>
  searchWeb?: (request: WebSearchSearchKeywordsRequest) => Promise<Pick<WebSearchResponse, 'results'>>
  fetchUrls?: (request: WebSearchFetchUrlsRequest) => Promise<Pick<WebSearchResponse, 'results'>>
}>

/** 交给模块 hooks 的那一份：只搬存在的键，不补默认值、不做判断。 */
export function webSearchHooksOf(deps: WebSearchHooksSource): WebSearchHooksSource {
  return Object.freeze({
    ...(deps.isWebSearchProviderReady === undefined ? {} : { isWebSearchProviderReady: deps.isWebSearchProviderReady }),
    ...(deps.searchWeb === undefined ? {} : { searchWeb: deps.searchWeb }),
    ...(deps.fetchUrls === undefined ? {} : { fetchUrls: deps.fetchUrls })
  })
}
