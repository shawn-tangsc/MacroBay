import type { IntelligenceSourceAdapter } from '@capabilities/data-sources'
import {
  BINANCE_SQUARE_NEWS_PARSER_VERSION,
  binanceSquareNewsToRawRecords,
  buildBinanceSquareNewsListUrl,
  isBinanceSquareNewsPayload,
  normalizeBinanceSquareNewsItem,
  parseBinanceSquareNewsPayload,
  parseBinanceSquareNewsResponse
} from './binanceSquareNewsParser'

/**
 * 广场新闻流：一次列表请求里每条新闻各成一条原始记录（与 GitHub releases 同一种形状），
 * 去重键用帖子 id。列表不带正文，正文由后续 enrich 按 id 取 detail。
 */
export const binanceSquareNewsAdapter: IntelligenceSourceAdapter = {
  adapterType: 'rest-api-poller',
  parserVersion: BINANCE_SQUARE_NEWS_PARSER_VERSION,
  supportedSourceIds: ['binance-square-news'],
  async collect({ config, runId, fetchText }) {
    if (!fetchText) return []
    const body = await fetchText(buildBinanceSquareNewsListUrl(config))
    const maxAgeDays = Number(config.adapterConfig.maxAgeDays)
    return binanceSquareNewsToRawRecords({
      config,
      runId,
      posts: parseBinanceSquareNewsResponse(body, new Date(), Number.isFinite(maxAgeDays) ? maxAgeDays : undefined)
    })
  },
  parseRawRecord({ rawRecord }) {
    const body = rawRecord.payloadBody ?? ''
    if (!isBinanceSquareNewsPayload(body)) {
      throw new Error('Binance Square news payload is not a post.')
    }
    return parseBinanceSquareNewsPayload(JSON.parse(body))
  },
  normalizeParsedItem({ config, parsed, detectedAt }) {
    return normalizeBinanceSquareNewsItem({ config, parsed, detectedAt })
  }
}