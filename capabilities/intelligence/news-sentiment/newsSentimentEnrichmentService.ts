import { logNewsSentimentScoring } from './newsSentimentScoringLog'
import { summarizeBodySuccess, utcDayKey } from './newsBodySuccessReport'
import type { PipelineReadPort } from '../contracts/newsSentimentPorts'
import {
  NEWS_SENTIMENT_BODY_SOURCE_IDS,
  type NewsDocumentRecord
} from '../schema/newsSentiment'
import { extractNewsBody, isNewsBodyUsable, NEWS_BODY_MIN_CHARS, NEWS_BODY_USABLE_MIN_CHARS } from './newsDocumentExtractor'
import { NEWS_ENRICH_BODY_BUDGET } from '../schema/newsBodyBudget'
import { binanceAnnouncementCodeFromUrl, binanceAnnouncementDetailUrl, extractBinanceAnnouncementBody } from './binanceAnnouncementBody'
import {
  binanceSquareContentDetailUrl,
  binanceSquarePostIdFromUrl,
  extractBinanceSquareNewsBody
} from '../square-hot-topics/binanceSquareNewsParser'
import {
  buildXArticleStatusUrl,
  extractXArticleBody,
  xArticlesApiBaseUrlOf,
  xStatusIdFromUrl
} from '../x-articles/xArticlesParser'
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
import { isWithinAdmissionWindow } from './newsSentimentAdmissionGate'

export function createNewsSentimentEnrichmentService(deps: {
  pipeline: Pick<PipelineReadPort, 'listItems'>
  store: Pick<NewsSentimentStore, 'getDocument' | 'upsertDocument'>
  fetchArticle: NewsArticleFetcher
  now: () => string
  /** Space out article requests; the publisher throttles bursts. */
  paceMs?: number
  /** Retry a short extraction once after this delay; throttled responses often come back empty. */
  retryShortAfterMs?: number
  /**
   * 按标题搜同一件事的其它报道（2026-12-10 三条路里的第二条）。
   * 传进来的实现自己保证「一次运行最多 1 次搜索」；不传则该路缺席（老调用方行为不变）。
   */
  searchArticle?: (input: { title: string; sourceId: string }) => Promise<string | undefined>
  /** 坏链接按 URL 退避（2026-12-10）：不传就是老行为（不退避），传了才按 URL 记失败次数。 */
  urlFailures?: Readonly<{
    shouldSkip: (url: string) => boolean
    recordFailure: (url: string, code: string, at: string) => void
    recordSuccess: (url: string) => void
  }>
  /** X 长文公开读取接口基址：取自源声明 `adapterConfig.apiBaseUrl`，不给就不抓 X 页面。 */
  xArticlesApiBaseUrl?: string
}) {
  const bodySources = new Set<string>(NEWS_SENTIMENT_BODY_SOURCE_IDS)
  /**
   * 当天是否已经打过成功率统计（2026-12-10）。按**本地日**判，不按 UTC——读者看得见的是本地日期。
   * 进程内记住即可：重启后当天会再打一行，属于「重跑一次」，不会造成误读。
   */
  let reportedForDay: string | undefined

  return {
    async enrichItems(input: { itemIds?: string[]; limit?: number; freshOnly?: boolean }): Promise<NewsSentimentEnrichmentResult> {
      const items = deps.pipeline.listItems()
      /**
       * 用户 2026-12-13：按轮次挡的额度退役。**只有调用方显式点名条数才截**（那是动作，不是配额）；
       * 不传 limit 就把这一轮候选全做——控量归判据，不归这里。
       */
      const limit = input.limit
      const requested = input.itemIds?.length
        ? input.itemIds
        : items
            .filter((item) => bodySources.has(item.sourceId) && needsDocument(deps.store, item.itemId))
            // 准入路径只补 3h 内的新条目正文，避免为旧闻白抓；rebuild/手动重抓不传 freshOnly，照旧全量。
            .filter((item) => input.freshOnly !== true || isWithinAdmissionWindow({ publishedAt: item.publishedAt, now: deps.now() }))
            // 最新优先：有界时先让可见窗口拿到正文；无界时顺序只影响先抓谁。
            .sort((left, right) => (right.publishedAt ?? '').localeCompare(left.publishedAt ?? ''))
            .map((item) => item.itemId)
      const selected = limit === undefined ? requested : requested.slice(0, limit)

      // 一次运行最多搜 1 次（用户/Chief 2026-12-10）：搜空了也要停，不许一条一条新闻各搜一次。
      let searchedThisRun = false
      let processed = 0
      let available = 0
      let tooShort = 0
      let failed = 0
      let skipped = 0

      for (const [index, itemId] of selected.entries()) {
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
        const existingDocument = deps.store.getDocument(itemId)
        // 补正文只给两次机会（入库一次、评分前一次，用户 2026-12-10）：试满就停，别每轮撞同一个坏链接。
        if (attemptsOf(existingDocument) >= NEWS_BODY_MAX_ATTEMPTS) {
          failed += 1
          continue
        }
        // BlockBeats 律动快讯：正文已在列表 payload 里清洗成纯文本，不另抓网页、不加载配图。
        if (item.sourceId === 'blockbeats-newsflash') {
          const url = item.url?.trim() ?? ''
          const content = item.summary?.trim() ?? ''
          if (content.length === 0) {
            deps.store.upsertDocument(failedDocument(item, url, 'list-content-missing', deps.now(), attemptsOf(existingDocument) + 1))
            failed += 1
            continue
          }
          const bodyText = content.slice(0, NEWS_ENRICH_BODY_BUDGET)
          const state = bodyText.length >= NEWS_BODY_MIN_CHARS ? 'available' as const : 'too-short' as const
          deps.store.upsertDocument({
            itemId,
            sourceId: item.sourceId,
            url,
            fetchedAt: deps.now(),
            bodyText,
            bodyChars: bodyText.length,
            state,
            bodySource: 'list-summary',
            bodyAttempts: attemptsOf(existingDocument) + 1
          })
          if (isNewsBodyUsable({ state, bodyText, bodyChars: bodyText.length })) available += 1
          else tooShort += 1
          continue
        }
        const url = item.url?.trim()
        const binanceCode = item.sourceId === 'binance-announcements' && url ? binanceAnnouncementCodeFromUrl(url) : undefined
        // 广场帖子：网页 `/square/post/<id>` 走正文口取 `bodyTextOnly`，不去解析那个对爬虫返回挑战页的网页。
        const squarePostId = item.sourceId === 'binance-square-news' && url ? binanceSquarePostIdFromUrl(url) : undefined
        // X 长文：不抓 x.com 页面（登录墙），按状态 id 走公开只读接口取 blocks JSON。
        const xStatusId = item.sourceId === 'x-articles' && url ? xStatusIdFromUrl(url) : undefined
        const xApiBase = xStatusId === undefined ? undefined : xArticlesApiBaseUrlOf({ apiBaseUrl: deps.xArticlesApiBaseUrl })
        const fetchUrl = item.sourceId === 'binance-announcements'
          ? (binanceCode ? binanceAnnouncementDetailUrl(binanceCode) : undefined)
          : item.sourceId === 'binance-square-news'
            ? (squarePostId ? binanceSquareContentDetailUrl(squarePostId) : undefined)
            : item.sourceId === 'x-articles'
              ? (xStatusId && xApiBase ? buildXArticleStatusUrl(xStatusId, xApiBase) : undefined)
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

        // 抽取路径：走自家结构化接口（广场帖 / 公告的内容口，`fetchUrl !== url`）算 `structured`，
        // 直接抓新闻网页再抽 HTML 算 `generic`。两条路都留着通用抽取做兜底，标记只为事后归因。
        const extractPath: 'structured' | 'generic' = fetchUrl !== url ? 'structured' : 'generic'
        if (deps.urlFailures?.shouldSkip(url)) {
          // 这个地址最近连续失败 3 次以上：不再请求，记码走人（别每轮都撞同一个坏链接）。
          deps.store.upsertDocument(failedDocument(item, url, 'url-backoff', deps.now(), attemptsOf(existingDocument) + 1))
          failed += 1
          continue
        }
        try {
          const response = await deps.fetchArticle(fetchUrl)
          if (response.status < 200 || response.status >= 300) {
            // 原文页打不开（403/500…）也走后两条路：搜索 → 列表摘要；都不行才落具名码。
            const viaSearch = searchedThisRun ? undefined : await searchFallback(deps, item)
            searchedThisRun = true
            if (viaSearch !== undefined) { deps.store.upsertDocument(viaSearch); available += 1; continue }
            const viaSummary = summaryFallback(item, url, existingDocument, deps.now())
            if (viaSummary !== undefined) { deps.store.upsertDocument(viaSummary); tooShort += 1; continue }
            deps.urlFailures?.recordFailure(url, `fetch-failed:${response.status}`, deps.now())
            deps.store.upsertDocument(failedDocument(item, url, `fetch-failed:${response.status}`, deps.now(), attemptsOf(existingDocument) + 1))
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
            ...(extracted.chars === 0 ? { failureCode: 'empty-body' } : { bodySource: 'article' as const }),
            bodyAttempts: attemptsOf(existingDocument) + 1,
            extractPath
          })
          deps.urlFailures?.recordSuccess(url)
          // 计数按**可用性**分，不按状态名：`too-short` 带 50 字以上正文时算可用（偏短）。
          if (isNewsBodyUsable({ state: extracted.state, bodyText: extracted.text, bodyChars: extracted.chars })) available += 1
          else tooShort += 1
        } catch (error) {
          // 具名失败码（2026-12-10 用户：「小模型没有 webfetch，抓取归脚本」）：代理不通与普通抓取失败
          // 必须分开，否则「网络没通」会被读成「这条页面没内容」。不抛、不阻塞其它条目。
          const code = isProxyError(error) ? 'proxy-unavailable' : 'fetch-failed:threw'
          // ② 按标题搜同一件事的其它报道（一次运行最多 1 次，由注入的实现保证）
          const searched = await searchFallback(deps, item)
          if (searched !== undefined) {
            deps.store.upsertDocument(searched)
            available += 1
            continue
          }
          // ③ 列表摘要兜底：不是全文，但能当最小事实；记录里标来源，下游知道这次判断基于什么。
          const summary = summaryFallback(item, url, existingDocument, deps.now())
          if (summary !== undefined) {
            deps.store.upsertDocument(summary)
            tooShort += 1
            continue
          }
          deps.urlFailures?.recordFailure(url, code, deps.now())
          deps.store.upsertDocument(failedDocument(item, url, code, deps.now(), attemptsOf(existingDocument) + 1))
          failed += 1
        }
      }

      // 收尾：每天一行按源成功率（用户 2026-12-10）。**0 条也打**——零候选不等于没跑。
      // 挂在补正文作业收尾而不是另起作业：一处改动就够，也不与既有的调度打架。
      // **统一按 UTC 日**（团队既有口径：读者看不见的记账用 UTC）。原来「今天」取本地日、
      // 条目时间取 UTC ISO 前 10 位，跨零点必然对不上——2026-12-11 实测每行都是 sources: []。
      // 日期键只在这一处算：`utcDayKey`。
      const day = utcDayKey(deps.now())
      if (day !== undefined && reportedForDay !== day) {
        reportedForDay = day
        const todaysItems = items.filter(item => utcDayKey(item.publishedAt) === day)
        const documents = todaysItems.map(item => deps.store.getDocument(item.itemId)).filter((doc): doc is NonNullable<typeof doc> => doc !== undefined)
        const report = summarizeBodySuccess({ date: day, items: todaysItems, documents })
        // 必须走平台日志口：裸 console 不进 `logs/app.log`（实测当天 0 命中），
        // 而这条统计的意义就是「能从日志回答问题」。
        logNewsSentimentScoring({
          marker: 'mi.news-sentiment.body-success',
          date: report.date,
          sources: report.sources.map(source => ({
            sourceId: source.sourceId, total: source.total, usable: source.usable,
            ...(source.rate === undefined ? {} : { rate: Number(source.rate.toFixed(3)) }),
            failureCodes: source.failureCodes
          })),
          belowTarget: report.belowTarget
        })
      }
      return { processed, available, tooShort, failed, skipped }
    }
  }
}

function extract(sourceId: string, bodyText: string): ReturnType<typeof extractNewsBody> {
  if (sourceId === 'binance-announcements') return extractBinanceAnnouncementBody({ json: bodyText })
  if (sourceId === 'binance-square-news') return extractBinanceSquareNewsBody({ json: bodyText })
  if (sourceId === 'x-articles') return extractXArticleBody({ json: bodyText })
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
  fetchedAt: string,
  bodyAttempts = 1
): NewsDocumentRecord {
  return {
    itemId: item.itemId,
    sourceId: item.sourceId,
    url,
    fetchedAt,
    bodyChars: 0,
    state: 'failed',
    failureCode,
    bodyAttempts
  }
}

/** 补正文只给两次机会（入库一次、评分前一次，用户 2026-12-10）；试满就停。 */
const NEWS_BODY_MAX_ATTEMPTS = 2

function attemptsOf(document: NewsDocumentRecord | undefined): number {
  return document?.bodyAttempts ?? 0
}

/** ② 搜索兜底：搜到正文就当 `search-result` 落库；搜不到返回 undefined，交给第三路。 */
async function searchFallback(
  deps: { searchArticle?: (input: { title: string; sourceId: string }) => Promise<string | undefined>; now: () => string },
  item: { itemId: string; sourceId: string; title?: string; url?: string }
): Promise<NewsDocumentRecord | undefined> {
  const title = item.title?.trim() ?? ''
  if (deps.searchArticle === undefined || title.length === 0) return undefined
  const body = await deps.searchArticle({ title, sourceId: item.sourceId })
  const text = body?.trim() ?? ''
  if (text.length < NEWS_BODY_USABLE_MIN_CHARS) return undefined
  return {
    itemId: item.itemId, sourceId: item.sourceId, url: item.url ?? '', fetchedAt: deps.now(),
    bodyText: text, bodyChars: text.length, state: 'available', bodySource: 'search-result', bodyAttempts: 1
  }
}

/** ③ 列表摘要：采集时拿到的摘要当最小事实，明确标「非全文」。 */
function summaryFallback(
  item: { itemId: string; sourceId: string; summary?: string; url?: string },
  url: string,
  existing: NewsDocumentRecord | undefined,
  now: string
): NewsDocumentRecord | undefined {
  const summary = item.summary?.trim() ?? ''
  if (summary.length === 0) return undefined
  return {
    itemId: item.itemId, sourceId: item.sourceId, url, fetchedAt: now,
    bodyText: summary, bodyChars: summary.length, state: 'too-short',
    bodySource: 'list-summary', bodyAttempts: attemptsOf(existing) + 1
  }
}
