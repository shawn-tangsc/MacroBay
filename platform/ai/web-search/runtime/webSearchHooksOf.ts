/**
 * 平台联网三条口的透传：供应商就绪判断、检索、正文抓取。
 *
 * 调用方把装配根收到的 deps 交给它；缺省的键不出现，调用方据此判「没接线」。
 * 不判断、不补默认值。
 */
import type {
  WebSearchFetchUrlsRequest,
  WebSearchResponse,
  WebSearchSearchKeywordsRequest
} from '../contracts/webSearchContracts'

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
