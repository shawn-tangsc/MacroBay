import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import type { NewsSentimentQuery } from '../schema/newsSentiment'
import { BLOGGER_FEED_MAX_LIMIT, type BloggerFeedQuery, type BloggerFeedView } from '../contracts/bloggerPosts'
import type { createIntelligenceService } from '../application/intelligenceService'
import type { IntelligenceReadPort } from '../public-query/intelligenceReadPort'
import { INTELLIGENCE_IPC_CHANNELS } from '../contracts/intelligenceIpcMethods'
import type { SquareHotTopicsBoardView } from '../contracts/squareHotTopicsBoard'
import type { MonkeySquadStatusResult } from '../contracts/monkeySquadStatus'
import {
  EMPTY_NEWS_INTEREST_PROFILE,
  interestTopicLinesOf,
  newsInterestProfilePolicy,
  type NewsInterestProfile,
  type NewsInterestProfileReadResult,
  type NewsInterestProfileSaveInput
} from '../contracts/newsInterestProfile'
import { INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB, INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB } from '../jobs/jobIds'
import { newsSentimentTriggerPolicy } from '../news-sentiment/newsSentimentTriggerPolicy'
import {
  normalizeXBloggerHandle,
  resolveXBloggerWhitelist,
  type XBloggerWhitelistIpcPort
} from '../contracts/xBloggerWhitelist'

/**
 * intelligence 服务 IPC 的过渡服务端口（§4.1.20.6 ① / §4.1.19）：平台统一端口只提供
 * `productId` 与 `ipc.register`，handler 真正要用的查询服务、舆情库出口、流水线作业入队
 * 仍由产品装配经 `configureIntelligenceServicePorts({ ipcServices })` 注入；能力自建（C-2）后删。
 */
export type IntelligenceIpcServicePorts = Readonly<{
  /** 情报查询服务（`createIntelligenceService` 的惰性取器：服务实例在各装配处只建一次）。 */
  service: () => ReturnType<typeof createIntelligenceService>
  /** 舆情库读/写/重建（装配处持有可重建的出口，这里按调用时现取）。 */
  newsSentiment?: Readonly<{
    query?: Readonly<{
      query: (input: NewsSentimentQuery) => Promise<unknown>
      getItem: (input: Readonly<{ itemId: string; asOf: string }>) => Promise<unknown>
    }>
    settings?: Readonly<{
      get: () => unknown
      save: (patch: Readonly<Record<string, unknown>>) => Promise<unknown>
    }>
    rebuildStorage?: () => Readonly<{ quarantinedCopy?: string }>
    scoring?: unknown
    requeueUnjudgedNews?: (input: Readonly<{ windowMs: number }>) => Promise<Readonly<{
      queued: boolean
      considered: number
      queuedCount: number
      skipped: number
    }>>
    readPatrol?: () => unknown
    /** 当前榜只读（申猴·情报黑市）：过期仍带 rows，从没抓到过返回 not-captured。 */
    readBoard?: () => SquareHotTopicsBoardView
  }>
  /** 六条情报只读查询（新闻情绪快照/序列、相关事件、影响时间线、来源健康、证据摘录）。 */
  queries?: IntelligenceReadPort
  /** 博主帖只读读口（申猴·情报黑市页面）：与巳蛇 get_blogger_posts 共用同一读函数。 */
  bloggerFeed?: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
  /** 申猴班组真实状态只读口（申猴小弟全量，不含申猴本人）。 */
  monkeySquadStatus?: () => MonkeySquadStatusResult | Promise<MonkeySquadStatusResult>
  /** 关注方向（r57 P1-3）：设置面只读/写画像文件，不触发推送/列表/判读行为。 */
  newsInterestProfile?: Readonly<{
    /** 三态读取：ok / missing（空画像）/ error（存在但读/解析/权限失败）。 */
    readResult: () => NewsInterestProfileReadResult
    save: (input: NewsInterestProfileSaveInput) => NewsInterestProfile
  }>
  /** X 博主白名单（r58）：get/resolve/save；resolve 只在用户操作时联网，save 不联网。 */
  xBloggerWhitelist?: XBloggerWhitelistIpcPort
  /** 流水线重建/重判作业入队（作业身份与文案由装配方持有）。 */
  enqueuePipelineJobs?: (
    jobIds: readonly string[],
    payload?: Readonly<Record<string, unknown>>
  ) => Promise<void>
}>


type TimelinePayload = { filter?: 'active-exposure' | 'watchlist' | 'both' | 'all'; limit?: number }
type WorkspaceStatePayload = {
  view?: 'overview' | 'timeline' | 'sentiment'
  filters?: unknown
  textMode?: 'translated' | 'original'
}
type WorkspaceFiltersPayload = unknown
type DetailPayload = {
  clusterId?: string
  itemId?: string
  aggregateId?: string
  textMode?: 'translated' | 'original'
}

/**
 * intelligence 自己的 IPC handler（§4.1.20.6 ①）：注册时 `productId` 由平台注入，通道名
 * 来自 `contracts/intelligenceIpcMethods.ts`，与 manifest `ipc[].channel` 同源。
 *
 * 只注册 intelligence 的通道；分析结论发送、手动宏观解读、日历提醒、核心指标源偏好等
 * 属于平台/其他能力，不在这里声明。
 */
export function registerIntelligenceIpc(
  register: ProductIpcRegistrar,
  productId: string,
  ports: IntelligenceIpcServicePorts
): void {
  const service = (): ReturnType<typeof createIntelligenceService> => ports.service()
  const newsSentiment = () => ports.newsSentiment
  const queries = (): IntelligenceReadPort => {
    if (ports.queries === undefined) throw new Error('intelligence-ipc-queries-unavailable')
    return ports.queries
  }
  const enqueue = async (
    jobIds: readonly string[],
    payload?: Readonly<Record<string, unknown>>
  ): Promise<void> => {
    if (ports.enqueuePipelineJobs === undefined) {
      throw new Error('intelligence-ipc-pipeline-enqueue-unavailable')
    }
    await ports.enqueuePipelineJobs(jobIds, payload)
  }

  register(productId, INTELLIGENCE_IPC_CHANNELS.getTimeline, async (payload) => {
    const query = (payload ?? {}) as TimelinePayload
    return service().getTimeline(query as never)
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getMonitoringScope, async () =>
    service().getMonitoringScope()
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.ingestEvent, async (payload) => {
    const event = (payload ?? {}) as {
      id?: string
      title?: string
      publishedAt?: string
      detectedAt?: string
    }
    if (!event.id?.trim() || !event.title?.trim() || !event.publishedAt || !event.detectedAt) {
      throw new Error('id, title, publishedAt, and detectedAt are required.')
    }
    return service().ingestNormalizedEvent(event as never)
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getWorkspaceState, async (payload) => {
    const input = (payload ?? {}) as WorkspaceStatePayload
    if (input.view && !['overview', 'timeline', 'sentiment'].includes(input.view)) {
      throw new Error(`Unknown workspace view "${input.view}".`)
    }
    return service().getWorkspaceState(input as never)
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getWorkspaceTimeline, async (payload) =>
    service().getWorkspaceTimeline((payload ?? {}) as WorkspaceFiltersPayload as never)
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.getSentimentAggregates, async (payload) =>
    service().getSentimentAggregates((payload ?? {}) as WorkspaceFiltersPayload as never)
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.getDetail, async (payload) => {
    const input = (payload ?? {}) as DetailPayload
    if (!input.clusterId && !input.itemId && !input.aggregateId) {
      throw new Error('clusterId, itemId, or aggregateId is required.')
    }
    return service().getDetail(input as never)
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getOperationsHealth, async () =>
    service().getOperationsHealth()
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.retryItemAssessment, async (payload) => {
    const input = (payload ?? {}) as { itemId?: string }
    if (!input.itemId?.trim()) throw new Error('itemId is required.')
    return service().retryItemAssessment({ itemId: input.itemId })
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getNewsSentiment, async (payload) => {
    const query = newsSentiment()?.query
    if (query === undefined) throw new Error('News sentiment is unavailable.')
    return query.query((payload ?? {}) as NewsSentimentQuery)
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getNewsSentimentPatrol, async () => {
    const readPatrol = newsSentiment()?.readPatrol
    if (readPatrol === undefined) throw new Error('Hot topics patrol is unavailable.')
    return readPatrol()
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getSquareHotTopicsBoard, async () => {
    const readBoard = newsSentiment()?.readBoard
    if (readBoard === undefined) throw new Error('Square hot topics board is unavailable.')
    return readBoard()
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getBloggerFeed, async (payload) => {
    const read = ports.bloggerFeed
    if (read === undefined) throw new Error('Blogger feed is unavailable.')
    const input = (payload ?? {}) as BloggerFeedQuery
    return read(input.limit === undefined || input.limit <= BLOGGER_FEED_MAX_LIMIT
      ? input
      : { ...input, limit: BLOGGER_FEED_MAX_LIMIT })
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getMonkeySquadStatus, async () => {
    const read = ports.monkeySquadStatus
    if (read === undefined) throw new Error('Monkey squad status is unavailable.')
    return read()
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getNewsSentimentItem, async (payload) => {
    const input = (payload ?? {}) as { itemId?: string; asOf?: string }
    if (!input.itemId?.trim() || !input.asOf?.trim()) throw new Error('itemId and asOf are required.')
    const query = newsSentiment()?.query
    if (query === undefined) throw new Error('News sentiment is unavailable.')
    return query.getItem({ itemId: input.itemId, asOf: input.asOf })
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getNewsSentimentSettings, async () => {
    const settings = newsSentiment()?.settings
    if (settings === undefined) throw new Error('News sentiment is unavailable.')
    return settings.get()
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.rebuildNewsSentiment, async () => {
    const rebuildStorage = newsSentiment()?.rebuildStorage
    if (rebuildStorage === undefined) throw new Error('News sentiment is unavailable.')
    const rebuilt = rebuildStorage()
    await enqueue([INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB], { rebuild: true })
    return rebuilt.quarantinedCopy
      ? { queued: true, quarantinedCopy: rebuilt.quarantinedCopy }
      : { queued: true }
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.rescoreNewsSentiment, async () => {
    const requeue = newsSentiment()?.requeueUnjudgedNews
    if (requeue === undefined) throw new Error('News sentiment is unavailable.')
    return requeue({ windowMs: newsSentimentTriggerPolicy.freshnessWindowMs })
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.saveNewsSentimentSettings, async (payload) => {
    const patch = (payload ?? {}) as Record<string, unknown>
    if (typeof patch !== 'object' || Array.isArray(patch)) throw new Error('A settings patch is required.')
    const settings = newsSentiment()?.settings
    if (settings === undefined) throw new Error('News sentiment is unavailable.')
    const result = await settings.save(patch)
    await enqueue([INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB], {}).catch(() => undefined)
    return result
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getNewsInterestProfile, async () => {
    const profile = ports.newsInterestProfile
    if (profile === undefined) throw new Error('News interest profile is unavailable.')
    const result = profile.readResult()
    if (result.state === 'ok') return result.profile
    if (result.state === 'missing') return EMPTY_NEWS_INTEREST_PROFILE
    throw new Error(`News interest profile could not be read (${result.reason}).`)
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.getXBloggerWhitelist, async () => {
    const whitelist = ports.xBloggerWhitelist
    if (whitelist === undefined) throw new Error('X blogger whitelist is unavailable.')
    const defaults = whitelist.defaults()
    const resolved = resolveXBloggerWhitelist({ read: whitelist.readResult(), defaults })
    if (resolved.state === 'error') {
      throw new Error(`X blogger whitelist could not be read (${resolved.reason}).`)
    }
    return {
      accounts: resolved.accounts,
      isDefault: resolved.isDefault,
      ...(resolved.updatedAt === undefined ? {} : { updatedAt: resolved.updatedAt }),
      defaults
    }
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.resolveXBloggerAccount, async (payload) => {
    const whitelist = ports.xBloggerWhitelist
    if (whitelist === undefined) throw new Error('X blogger whitelist is unavailable.')
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('x-blogger-whitelist-invalid-handle')
    }
    const handle = normalizeXBloggerHandle((payload as Record<string, unknown>).handle)
    if (handle === undefined) throw new Error('x-blogger-whitelist-invalid-handle')
    return await whitelist.resolve(handle)
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.saveXBloggerWhitelist, async (payload) => {
    const whitelist = ports.xBloggerWhitelist
    if (whitelist === undefined) throw new Error('X blogger whitelist is unavailable.')
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('x-blogger-whitelist-invalid-shape')
    }
    const accounts = (payload as Record<string, unknown>).accounts
    if (!Array.isArray(accounts)) throw new Error('x-blogger-whitelist-invalid-shape')
    const saved = whitelist.save(accounts)
    const readback = whitelist.readResult()
    if (
      readback.state !== 'ok'
      || readback.updatedAt !== saved.updatedAt
      || readback.accounts.length !== saved.accounts.length
      || readback.accounts.some((account, index) => {
        const expected = saved.accounts[index]
        return expected === undefined
          || account.restId !== expected.restId
          || account.handle !== expected.handle
          || account.label !== expected.label
          || account.description !== expected.description
      })
    ) {
      throw new Error('x-blogger-whitelist-save-verify-failed')
    }
    const defaults = whitelist.defaults()
    return { accounts: saved.accounts, isDefault: false, updatedAt: saved.updatedAt, defaults }
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile, async (payload) => {
    const profile = ports.newsInterestProfile
    if (profile === undefined) throw new Error('News interest profile is unavailable.')
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('A profile patch is required.')
    }
    const patch = payload as Record<string, unknown>
    if (typeof patch.topics !== 'string') throw new Error('topics must be one topic per line.')
    const topics = interestTopicLinesOf(patch.topics)
    if (topics.length > newsInterestProfilePolicy.maxTopics) {
      throw new Error('At most 20 topics are allowed.')
    }
    if (topics.reduce((total, topic) => total + topic.length, 0) > newsInterestProfilePolicy.maxChars) {
      throw new Error('At most 500 characters are allowed.')
    }
    const current = profile.readResult()
    if (current.state === 'error') {
      // 坏文件先报错，不把「读不到」当空画像覆盖掉。
      throw new Error(`News interest profile could not be read (${current.reason}).`)
    }
    let threshold: number
    if (patch.threshold === undefined) {
      threshold = current.state === 'ok' ? current.profile.threshold : newsInterestProfilePolicy.defaultThreshold
    } else if (
      typeof patch.threshold === 'number'
      && Number.isInteger(patch.threshold)
      && patch.threshold >= newsInterestProfilePolicy.minThreshold
      && patch.threshold <= newsInterestProfilePolicy.maxThreshold
    ) {
      threshold = patch.threshold
    } else {
      throw new Error('threshold must be an integer from 1 to 10.')
    }
    const saved = profile.save({ topics: patch.topics, threshold })
    // 存储的写失败按「返回新值」处理（不抛进判读链）；设置面要的是真实落盘，
    // 所以这里读回复核一次，没写进去就按失败报给界面。
    const readback = profile.readResult()
    if (
      readback.state !== 'ok'
      || readback.profile.updatedAt !== saved.updatedAt
      || readback.profile.threshold !== saved.threshold
      || readback.profile.topics.length !== saved.topics.length
      || readback.profile.topics.some((topic, index) => topic !== saved.topics[index])
    ) {
      throw new Error('News interest profile could not be saved.')
    }
    return saved
  })

  register(productId, INTELLIGENCE_IPC_CHANNELS.querySentimentSnapshot, async (payload) =>
    queries().querySentimentSnapshot(asTimeBoundInput(payload))
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.querySentimentSeries, async (payload) =>
    queries().querySentimentSeries(asTimeBoundInput(payload))
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.queryRelatedEvents, async (payload) =>
    queries().queryRelatedEvents(asTimeBoundInput(payload))
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.queryImpactTimeline, async (payload) =>
    queries().queryImpactTimeline(asTimeBoundInput(payload))
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.getSourceHealth, async (payload) =>
    queries().getSourceHealth(asTimeBoundInput(payload))
  )

  register(productId, INTELLIGENCE_IPC_CHANNELS.getEvidenceExcerpt, async (payload) =>
    queries().getEvidenceExcerpt(asEvidenceInput(payload))
  )
}

function asTimeBoundInput(input: unknown): never {
  const value = (input ?? {}) as { asOf?: string }
  if (!value.asOf?.trim()) throw new Error('asOf is required.')
  return value as never
}

function asEvidenceInput(input: unknown): never {
  const value = (input ?? {}) as {
    asOf?: string
    evidenceRefId?: string
    itemId?: string
    impactId?: string
    clusterId?: string
  }
  if (!value.asOf?.trim()) throw new Error('asOf is required.')
  if (!value.evidenceRefId?.trim() && !value.itemId?.trim() && !value.impactId?.trim() && !value.clusterId?.trim()) {
    throw new Error('evidenceRefId, itemId, impactId, or clusterId is required.')
  }
  return value as never
}
