import { newsBudgetLimits } from '../../../contracts/newsBudgetLimits'
import type { IntelligencePipeline } from '../application/intelligencePipeline'
import {
  NEWS_SENTIMENT_BODY_SOURCE_IDS,
  type NewsDocumentRecord
} from '../schema/newsSentiment'
import { extractNewsBody, isNewsBodyUsable } from './newsDocumentExtractor'
import { binanceAnnouncementCodeFromUrl, binanceAnnouncementDetailUrl, extractBinanceAnnouncementBody } from './binanceAnnouncementBody'
import {
  binanceSquareContentDetailUrl,
  binanceSquarePostIdFromUrl,
  extractBinanceSquareNewsBody
} from '../adapters/binanceSquareNewsParser'
import type { NewsSentimentStore } from './newsSentimentStore'

export type NewsArticleFetcher = (url: string) => Promise<{ status: number; bodyText: string }>

export type NewsSentimentEnrichmentResult = Readonly<{
  processed: number
  available: number
  tooShort: number
  failed: number
  skipped: number
}>

/**
 * 抓正文并落 `news_document`。Binance 公告页有 WAF，改走公开的 CMS detail API。
 * 单次运行有界，失败只写状态，不抛出整批。
 */
export function createNewsSentimentEnrichmentService(deps: {
  pipeline: Pick<IntelligencePipeline, 'listItems'>
  store: Pick<NewsSentimentStore, 'getDocument' | 'upsertDocument'>
  fetchArticle: NewsArticleFetcher
  now: () => string
  maxPerRun?: number
  /** Space out article requests; the publisher throttles bursts. */
  paceMs?: number
  /** Retry a short extraction once after this delay; throttled responses often come back empty. */
  retryShortAfterMs?: number
}) {
  const bodySources = new Set<string>(NEWS_SENTIMENT_BODY_SOURCE_IDS)

  return {
    async enrichItems(input: { itemIds?: string[]; limit?: number }): Promise<NewsSentimentEnrichmentResult> {
      const items = deps.pipeline.listItems()
      const limit = input.limit ?? deps.maxPerRun ?? newsBudgetLimits().enrichPerRun
      const requested = input.itemIds?.length
        ? input.itemIds
        : items
            .filter((item) => bodySources.has(item.sourceId) && needsDocument(deps.store, item.itemId))
            // The pass is capped; newest first so the visible window gets bodies before older backlog.
            .sort((left, right) => (right.publishedAt ?? '').localeCompare(left.publishedAt ?? ''))
            .slice(0, limit)
            .map((item) => item.itemId)

      let processed = 0
      let available = 0
      let tooShort = 0
      let failed = 0
      let skipped = 0

      for (const [index, itemId] of requested.slice(0, limit).entries()) {
        if (index > 0 && deps.paceMs) await sleep(deps.paceMs)
        const item = items.find((entry) => entry.itemId === itemId)
        if (!item || !bodySources.has(item.sourceId)) {
          skipped += 1
          continue
        }
        const existing = deps.store.getDocument(itemId)
        // 「有正文且够长」才算已抓过；`too-short` 现在也可能带正文（2026-12-09）。
        if (isNewsBodyUsable(existing)) {
          skipped += 1
          continue
        }

        processed += 1
        const url = item.url?.trim()
        const binanceCode = item.sourceId === 'binance-announcements' && url ? binanceAnnouncementCodeFromUrl(url) : undefined
        // 广场帖子：网页 `/square/post/<id>` 走正文口取 `bodyTextOnly`，不去解析那个对爬虫返回挑战页的网页。
        const squarePostId = item.sourceId === 'binance-square-news' && url ? binanceSquarePostIdFromUrl(url) : undefined
        const fetchUrl = item.sourceId === 'binance-announcements'
          ? (binanceCode ? binanceAnnouncementDetailUrl(binanceCode) : undefined)
          : item.sourceId === 'binance-square-news'
            ? (squarePostId ? binanceSquareContentDetailUrl(squarePostId) : undefined)
            : url
        if (!url) {
          deps.store.upsertDocument(failedDocument(item, '', 'url-missing', deps.now()))
          failed += 1
          continue
        }
        if (!fetchUrl) {
          deps.store.upsertDocument(failedDocument(item, url, 'fetch-failed:no-article-code', deps.now()))
          failed += 1
          continue
        }

        try {
          const response = await deps.fetchArticle(fetchUrl)
          if (response.status < 200 || response.status >= 300) {
            deps.store.upsertDocument(failedDocument(item, url, `fetch-failed:${response.status}`, deps.now()))
            failed += 1
            continue
          }
          let extracted = extract(item.sourceId, response.bodyText)
          if (extracted.state !== 'available' && deps.retryShortAfterMs) {
            await sleep(deps.retryShortAfterMs)
            const retry = await deps.fetchArticle(fetchUrl)
            if (retry.status >= 200 && retry.status < 300) extracted = extract(item.sourceId, retry.bodyText)
          }
          // 页面抓到了但没有正文：与「抓取失败」是两个原因，但那仍是「抓过、太短」这一类，
          // 所以保留 `state`（可供重建重抓），只把原因码写清楚。
          deps.store.upsertDocument({
            itemId,
            sourceId: item.sourceId,
            url,
            fetchedAt: deps.now(),
            ...(extracted.text ? { bodyText: extracted.text } : {}),
            bodyChars: extracted.chars,
            state: extracted.state,
            ...(extracted.chars === 0 ? { failureCode: 'empty-body' } : {})
          })
          // 计数按**可用性**分，不按状态名：`too-short` 带 50 字以上正文时算可用（偏短）。
          if (isNewsBodyUsable({ state: extracted.state, bodyText: extracted.text, bodyChars: extracted.chars })) available += 1
          else tooShort += 1
        } catch (error) {
          // 具名失败码（2026-12-10 用户：「小模型没有 webfetch，抓取归脚本」）：代理不通与普通抓取失败
          // 必须分开，否则「网络没通」会被读成「这条页面没内容」。不抛、不阻塞其它条目。
          const code = isProxyError(error) ? 'proxy-unavailable' : 'fetch-failed:threw'
          deps.store.upsertDocument(failedDocument(item, url, code, deps.now()))
          failed += 1
        }
      }

      return { processed, available, tooShort, failed, skipped }
    }
  }
}

function extract(sourceId: string, bodyText: string): ReturnType<typeof extractNewsBody> {
  if (sourceId === 'binance-announcements') return extractBinanceAnnouncementBody({ json: bodyText })
  if (sourceId === 'binance-square-news') return extractBinanceSquareNewsBody({ json: bodyText })
  return extractNewsBody({ sourceId, html: bodyText })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function needsDocument(
  store: Pick<NewsSentimentStore, 'getDocument'>,
  itemId: string
): boolean {
  const document = store.getDocument(itemId)
  // Only a stored body is final. A short or failed fetch may have been a different response
  // variant, so the next pass tries again instead of keeping an empty excerpt forever.
  return !document || document.state !== 'available'
}

function isProxyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /proxy|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|tunnel/iu.test(message)
}

function failedDocument(
  item: { itemId: string; sourceId: string },
  url: string,
  failureCode: string,
  fetchedAt: string
): NewsDocumentRecord {
  return {
    itemId: item.itemId,
    sourceId: item.sourceId,
    url,
    fetchedAt,
    bodyChars: 0,
    state: 'failed',
    failureCode
  }
}
