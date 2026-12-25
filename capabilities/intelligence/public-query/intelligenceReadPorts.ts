import type { IntelligenceItem } from '../schema/intelligenceItem'
import type { MetricIntelligenceEvent } from '../schema/intelligenceMetricEvent'
import type { NewsSentimentQuery, NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsSentimentView } from '../contracts/newsSentimentUiContracts'
import { BLOGGER_FEED_MATERIAL_MAX_LIMIT, type BloggerFeedQuery, type BloggerFeedView } from '../contracts/bloggerPosts'
import type {
  BloggerPostValueState,
  BloggerPostValueStatesResult,
  HotTopicBoardResult,
  NewHotTopicsFeed,
  NewHotTopicsQuery,
  NewsMaterialsFeed,
  NewsMaterialsQuery,
  PostCandidateSourceReadPort,
  WorthyTopicsResult
} from '../contracts/postCandidateSource'
import type {
  MonkeyHandoffReadInput,
  MonkeyHandoffReadPage,
  MonkeyHandoffReadPort
} from '../contracts/monkeyHandoff'
import { createBloggerValueVisibility } from '../blogger-value/bloggerValueVisibility'
import type { NewsWorkLogJudgement } from '../contracts/newsWorkLogContent'
import type { PersistedNewsItemReader } from '../store/persistedNewsItemReader'
import type {
  IntelligencePipeline,
  IntelligenceSourcesService,
  IntelligenceTranslationService,
  RawRecordStore,
  RetainedStore,
  SourceProfileStore
} from '@capabilities/data-sources'
import {
  configuredIntelligenceRuntime,
  configuredIntelligenceSelfRuntime,
  configuredNewsRetentionStore,
  syncIntelligenceSquareHotTopics
} from '../analysis/intelligenceRuntime'
import { SQUARE_HOT_TOPICS_SOURCE_ID } from '../square-hot-topics/squareHotTopicsJob'
import { postNewsReadPort, type NewsPostReadPort } from '../news-sentiment/postNewsReadPort'
import { readNewsMaterialsBound } from '../news-sentiment/newsMaterialsFeedRead'
import { readNewHotTopicsAt } from '../square-hot-topics/newHotTopicsRead'
import { readHotTopicBoardAt, readWorthyTopicsAt } from '../square-hot-topics/squareHotTopicsWorthy'
import { createNewsSentimentRetentionTarget } from '../news-sentiment/newsSentimentRetention'
import { createMonkeyHandoffRetentionTarget } from '../store/monkeyHandoffStore'
import { createBloggerMetricsRetentionTarget } from '../store/bloggerMetricsStore'
import { bloggerPostExcerptOf } from '../blogger-growth/bloggerHighGrowthCopy'
import type { MonkeySquadStatusResult } from '../contracts/monkeySquadStatus'
import { bloggerRawPostOf } from '../x-bloggers/bloggerRawPost'
import { xBloggerDedupeKey } from '../x-bloggers/xBloggersParser'
import {
  bloggerMetricsPolicy,
  bloggerMetricsPostKey,
  computeBloggerGrowth,
  type BloggerGrowthAlertsQuery,
  type BloggerGrowthAlertsResult,
  type BloggerPostMetricsQuery,
  type BloggerPostMetricsQueryResult
} from '../contracts/bloggerMetrics'
import { decideItemTriggerSeverity, isNewsSeveritySource } from '../analysis/analysisItemSeverity'
import {
  createIntelligenceReadPort,
  type IntelligenceReadPort,
  type IntelligenceReadPortInput
} from './intelligenceReadPort'

export type {
  BloggerPostValueState,
  BloggerPostValueStatesResult,
  HotTopicBoardItem,
  HotTopicBoardResult,
  NewHotTopicsFeed,
  NewHotTopicsQuery,
  NewsCandidateMaterial,
  NewsMaterialsFeed,
  NewsMaterialsQuery,
  PostCandidateSourceNewHotTopicItem,
  PostCandidateSourceReadPort,
  WorthyTopicItem,
  WorthyTopicsResult
} from '../contracts/postCandidateSource'
export type { HotTopicMomentum } from '../contracts/squareHotTopics'

/**
 * intelligence 的进程内公开读口对象（§4.1.20.2，manifest `readPorts` 指向这里）。
 *
 * 查询类方法由 `configureIntelligenceReadPorts(input)` 装配（流水线、源目录与来源覆盖策略由
 * 平台/产品装配注入；未配置时显式抛错，不答成空数据）。分析钩子读口复用已配置的运行时读口。
 */
export type IntelligenceReadPorts = Readonly<{
  querySentimentSnapshot: IntelligenceReadPort['querySentimentSnapshot']
  querySentimentSeries: IntelligenceReadPort['querySentimentSeries']
  queryRelatedEvents: IntelligenceReadPort['queryRelatedEvents']
  queryImpactTimeline: IntelligenceReadPort['queryImpactTimeline']
  getEvidenceExcerpt: IntelligenceReadPort['getEvidenceExcerpt']
  getSourceHealth: IntelligenceReadPort['getSourceHealth']
  queryNewsSentiment: (input: NewsSentimentQuery) => Promise<NewsSentimentView>
  /** 申猴 → 辰龙 交接读口：两个方法不合并（event 仅 handoff，lead 仅 lead）。 */
  queryMonkeyHandoffEvents: (input?: MonkeyHandoffReadInput) => Promise<MonkeyHandoffReadPage>
  queryMonkeyHandoffLeads: (input?: MonkeyHandoffReadInput) => Promise<MonkeyHandoffReadPage>
  listItems: () => readonly IntelligenceItem[]
  listRevisions: () => readonly Readonly<{ itemId: string; detectedAt: string }>[]
  listLatestNewsSentiment: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  newsJudgementOf: (itemId: string) => NewsWorkLogJudgement | undefined
  decideItemTriggerSeverity: typeof decideItemTriggerSeverity
  isNewsSeveritySource: typeof isNewsSeveritySource
  /** 发帖线读口（we-media 经 `ports.readPorts.get('intelligence')` 取；实现仍是本包 `postNewsReadPort`）。 */
  postNewsReadPort: NewsPostReadPort
  /** 申猴 → 巳蛇 候选来源读口：热点 worthy + 白名单博主帖全量（不走交接单 / lead，E5）。 */
  postCandidateSourceReadPort: PostCandidateSourceReadPort
  /** 博主帖计数最新值 + 样本 + 展示用浏览增速（只读，不新增 IPC）。 */
  queryBloggerPostMetrics: (input: BloggerPostMetricsQuery) => Promise<BloggerPostMetricsQueryResult>
  /** 高增速提醒只读口（巳蛇消费 `channel:'we-media'` 的 triggered 行；读失败 unavailable）。 */
  readBloggerGrowthAlerts: (input: BloggerGrowthAlertsQuery) => Promise<BloggerGrowthAlertsResult>
  /** 申猴班组真实状态只读口（小弟全量、不含申猴；读失败/未配置明确 unavailable）。 */
  queryMonkeySquadStatus: () => Promise<MonkeySquadStatusResult>
  /** 持久化条目读口（macro-research 经 `ports.readPorts.get('intelligence')` 晚取）；未装配时为 undefined。 */
  readonly readItem: PersistedNewsItemReader | undefined
  /**
   * 舆情库每日清理目标（data-sources 不得 import intelligence，经 `ports.readPorts.get('intelligence')`
   * 晚取）；没有留存库时为 undefined，清理那一站跳过而不是当成「零行要删」。
   */
  readonly newsRetentionTarget: RetainedStore | undefined
  /**
   * 共享存储（source profile / raw records / 带凭据取文）与流水线指标事件：
   * event-watch 与 macro-research 经 `ports.readPorts.get('intelligence')` 晚取同一份实例，
   * 不在各自能力里另建第二份覆盖同一文件。未配置时返回 undefined。
   */
  readonly sourceProfileStore: SourceProfileStore | undefined
  readonly rawRecordStore: RawRecordStore | undefined
  readonly fetchText: ((url: string, sourceId: string) => Promise<string>) | undefined
  readonly listMetricEvents: () => readonly MetricIntelligenceEvent[]
  /** 自建运行时持有的同一份流水线/服务实例；data-sources 经读口取用，不另建第二份。 */
  readonly pipeline: IntelligencePipeline | undefined
  readonly sourcesService: IntelligenceSourcesService | undefined
  readonly translationService: IntelligenceTranslationService | undefined
  readonly retryItemAssessment: ((input: Readonly<{ itemId: string }>) => Promise<Readonly<Record<string, unknown>>>) | undefined
  readonly onSourceEnabledChanged: (sourceId: string) => Promise<void>
}>

let configuredReadPort: IntelligenceReadPort | undefined

/** 平台装配/能力 configure 在启动时绑定一次；传 `undefined` 只供用例清理。 */
export function configureIntelligenceReadPorts(input: IntelligenceReadPortInput | undefined): void {
  configuredReadPort = input === undefined ? undefined : createIntelligenceReadPort(input)
}

/** 自建运行时装配用：直接把已建好的读口交给读口对象（不再经产品传 pipeline/策略）。 */
export function installIntelligenceReadPortForRuntime(port: IntelligenceReadPort | undefined): void {
  configuredReadPort = port
}

export function intelligenceReadPortsConfigured(): boolean {
  return configuredReadPort !== undefined
}

function requireReadPort(): IntelligenceReadPort {
  if (configuredReadPort === undefined) throw new Error('intelligence-read-port-unconfigured')
  return configuredReadPort
}

export const querySentimentSnapshot: IntelligenceReadPorts['querySentimentSnapshot'] = async (input) =>
  requireReadPort().querySentimentSnapshot(input)
export const querySentimentSeries: IntelligenceReadPorts['querySentimentSeries'] = async (input) =>
  requireReadPort().querySentimentSeries(input)
export const queryRelatedEvents: IntelligenceReadPorts['queryRelatedEvents'] = async (input) =>
  requireReadPort().queryRelatedEvents(input)
export const queryImpactTimeline: IntelligenceReadPorts['queryImpactTimeline'] = async (input) =>
  requireReadPort().queryImpactTimeline(input)
export const getEvidenceExcerpt: IntelligenceReadPorts['getEvidenceExcerpt'] = async (input) =>
  requireReadPort().getEvidenceExcerpt(input)
export const getSourceHealth: IntelligenceReadPorts['getSourceHealth'] = async (input) =>
  requireReadPort().getSourceHealth(input)

export const queryNewsSentiment = async (input: NewsSentimentQuery): Promise<NewsSentimentView> => {
  const query = configuredIntelligenceRuntime()?.reads.queryNewsSentiment
  if (query !== undefined) return query.query(input)
  return {
    state: 'unavailable',
    asOf: input.asOf,
    generatedAt: new Date().toISOString(),
    window: input.window,
    items: [],
    caveats: []
  }
}

function requireMonkeyHandoffStore() {
  const store = configuredIntelligenceSelfRuntime()?.monkeyHandoffStore
  if (store === undefined) throw new Error('monkey-handoff-store-unavailable')
  return store
}

export const queryMonkeyHandoffEvents: IntelligenceReadPorts['queryMonkeyHandoffEvents'] = async (input) =>
  requireMonkeyHandoffStore().queryEvents(input)

/**
 * 申猴 → 辰龙 lead 读口（用户 2026-12-25 纠正）：辰龙只收**舆情（新闻）** lead；hot-topic / x-post
 * lead 一律不返回（过滤在 store 查询层先做再分页，不页内筛）。`event` 交接与
 * `queryMonkeyHandoffEvents` 不动。x-post lead 行仍保留给每日摘要「博主观点」内部使用，但不会从这里出去。
 */
export const queryMonkeyHandoffLeads: IntelligenceReadPorts['queryMonkeyHandoffLeads'] = async (input) =>
  requireMonkeyHandoffStore().queryLeadsFiltered(input, (record) => record.sourceKind === 'news')

export const listItems: IntelligenceReadPorts['listItems'] = () =>
  configuredIntelligenceRuntime()?.reads.listItems() ?? []
export const listRevisions: IntelligenceReadPorts['listRevisions'] = () =>
  configuredIntelligenceRuntime()?.reads.listRevisions() ?? []
export const listLatestNewsSentiment: IntelligenceReadPorts['listLatestNewsSentiment'] = (itemId, asOf) =>
  configuredIntelligenceRuntime()?.reads.latestNewsSentiment(itemId, asOf)
export const newsJudgementOf: IntelligenceReadPorts['newsJudgementOf'] = (itemId) =>
  configuredIntelligenceRuntime()?.reads.newsJudgementOf?.(itemId)

export type PostCandidateSourceReadPortDeps = Readonly<{
  readWorthyTopics: () => WorthyTopicsResult | Promise<WorthyTopicsResult>
  readHotTopicBoard?: () => HotTopicBoardResult | Promise<HotTopicBoardResult>
  readNewHotTopics?: (input?: NewHotTopicsQuery) => NewHotTopicsFeed | Promise<NewHotTopicsFeed>
  readBloggerPosts?: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
  readNewsMaterials?: (input?: NewsMaterialsQuery) => NewsMaterialsFeed | Promise<NewsMaterialsFeed>
  /** 博主帖信息价值状态（r55 §十二）：给巳蛇候选撤下；未接 → unavailable。 */
  readBloggerPostValueStates?: (refs: readonly string[]) => BloggerPostValueStatesResult | Promise<BloggerPostValueStatesResult>
}>

async function queryBloggerPostMetricsImpl(input: BloggerPostMetricsQuery): Promise<BloggerPostMetricsQueryResult> {
  const self = configuredIntelligenceSelfRuntime()
  const store = self?.bloggerMetricsStore
  if (store === undefined) return { state: 'unavailable', reason: 'blogger-metrics-store-unavailable' }
  const statusId = input.statusId?.trim()
  const postKey = input.postKey?.trim() !== undefined && input.postKey.trim() !== ''
    ? (input.postKey.trim().startsWith('x-post:') || input.postKey.trim().startsWith('x:post:')
        ? input.postKey.trim().replace(/^x:post:/, 'x-post:')
        : bloggerMetricsPostKey(input.postKey.trim()))
    : statusId === undefined || statusId === ''
      ? undefined
      : bloggerMetricsPostKey(statusId)
  if (postKey === undefined) return { state: 'unavailable', reason: 'blogger-metrics-post-key-required' }
  const rawAsOf = input.asOf?.trim() ?? ''
  const asOf = rawAsOf === '' ? new Date().toISOString() : rawAsOf
  const asOfMs = Date.parse(asOf)
  if (!Number.isFinite(asOfMs)) return { state: 'unavailable', reason: 'invalid-as-of' }
  const requestedWindow = input.seriesWindowMs
  const seriesWindowMs = typeof requestedWindow === 'number' && Number.isFinite(requestedWindow) && requestedWindow > 0
    ? requestedWindow
    : bloggerMetricsPolicy.defaultSeriesWindowMs
  try {
    const latest = store.latestByPostKeys([postKey]).get(postKey)
    if (latest === undefined) return { state: 'empty' }
    const fromIso = new Date(asOfMs - seriesWindowMs).toISOString()
    const samples = store.samplesForPost(postKey, {
      fromIso,
      toIso: new Date(asOfMs).toISOString(),
      limit: bloggerMetricsPolicy.maxSeriesSamples
    })
    const growth = computeBloggerGrowth({ publishedAt: latest.postedAt, asOf, samples })
    return {
      state: 'available',
      postKey,
      publishedAt: latest.postedAt,
      asOf,
      latest: { observedAt: latest.observedAt, source: latest.source, counts: latest.counts },
      samples,
      growthState: growth.state,
      ...(growth.state === 'available' ? { growth } : {})
    }
  } catch (error) {
    return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}

async function readBloggerGrowthAlertsImpl(input: BloggerGrowthAlertsQuery): Promise<BloggerGrowthAlertsResult> {
  const self = configuredIntelligenceSelfRuntime()
  const store = self?.bloggerMetricsStore
  if (store === undefined) return { state: 'unavailable', reason: 'blogger-metrics-store-unavailable' }
  try {
    const alerts = store.listTriggeredGrowthAlerts({
      channel: input.channel,
      ...(input.since === undefined ? {} : { since: input.since })
    }).map((alert) => {
      try {
        const record = self?.rawRecordStore.findBySourceDedupeKey('x-bloggers', xBloggerDedupeKey(alert.postId))
        if (record === undefined) return alert
        const post = bloggerRawPostOf(record, (entry) => self!.rawRecordStore.readPayloadBody(entry))
        const excerpt = post?.textState === 'available' ? bloggerPostExcerptOf(post.text) : undefined
        return excerpt === undefined ? alert : { ...alert, excerpt }
      } catch {
        return alert
      }
    })
    return { state: 'available', alerts, asOf: new Date().toISOString() }
  } catch (error) {
    return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}

async function queryMonkeySquadStatusImpl(): Promise<MonkeySquadStatusResult> {
  const self = configuredIntelligenceSelfRuntime()
  const read = self?.ipc.monkeySquadStatus
  if (read === undefined) return { state: 'unavailable', reason: 'squad-status-runtime-unavailable' }
  try {
    return await read()
  } catch (error) {
    return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * 不传 limit = 要 7 天窗内全部白名单帖（「博主帖全量给巳蛇」）：用只读函数的硬上限
 * （material 上限），不是页面用的 30 条默认——那个口径到这里会漏帖。
 */
function bloggerFeedQueryForAll(query: BloggerFeedQuery | undefined): BloggerFeedQuery {
  if (query === undefined) return { limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT }
  return query.limit === undefined ? { ...query, limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT } : query
}

/** 读口构造（方便用例注入）；生产用下面的单例：worthy 走晚绑定热点库，博主帖走自建运行时读口。 */
export function createPostCandidateSourceReadPort(deps: PostCandidateSourceReadPortDeps): PostCandidateSourceReadPort {
  const port: PostCandidateSourceReadPort = {
    readWorthyTopics: async () => deps.readWorthyTopics(),
    readHotTopicBoard: async () => {
      const reader = deps.readHotTopicBoard
      if (reader === undefined) return { state: 'unavailable', reason: 'hot-topic-board-reader-unwired' }
      return reader()
    },
    readNewHotTopics: async (input) => {
      const reader = deps.readNewHotTopics
      if (reader === undefined) return { state: 'unavailable', reason: 'new-hot-topics-reader-unwired' }
      return reader(input)
    },
    readBloggerPosts: async (query) => {
      const reader = deps.readBloggerPosts
      if (reader === undefined) {
        const now = new Date().toISOString()
        return { state: 'unavailable', asOf: now, generatedAt: now, reason: 'blogger-feed-reader-unwired' }
      }
      return reader(bloggerFeedQueryForAll(query))
    },
    readNewsMaterials: async (input) => {
      const reader = deps.readNewsMaterials
      if (reader === undefined) return { state: 'unavailable', reason: 'news-materials-reader-unwired' }
      return reader(input)
    },
    readBloggerPostValueStates: async (refs) => {
      const reader = deps.readBloggerPostValueStates
      if (reader === undefined) return { state: 'unavailable', reason: 'blogger-value-store-unavailable' }
      return reader(refs)
    }
  }
  return Object.freeze(port)
}

export const postCandidateSourceReadPort: PostCandidateSourceReadPort = Object.freeze({
  readWorthyTopics: async () => readWorthyTopicsAt(new Date().toISOString()),
  readHotTopicBoard: async () => readHotTopicBoardAt(new Date().toISOString()),
  readNewHotTopics: async (input) => readNewHotTopicsAt(input),
  readBloggerPosts: async (query) => {
    const reader = configuredIntelligenceSelfRuntime()?.reads.readBloggerFeed
    if (reader === undefined) {
      const now = new Date().toISOString()
      return { state: 'unavailable', asOf: now, generatedAt: now, reason: 'blogger-feed-reader-unwired' }
    }
    return reader(bloggerFeedQueryForAll(query))
  },
  readNewsMaterials: async (input) => readNewsMaterialsBound(input),
  readBloggerPostValueStates: async (refs) => {
    const self = configuredIntelligenceSelfRuntime()
    const valueStore = self?.bloggerValueStore
    if (self === undefined || valueStore === undefined) {
      return { state: 'unavailable', reason: 'blogger-value-store-unavailable' }
    }
    try {
      const visibility = createBloggerValueVisibility({ valueStore, rawRecordStore: self.rawRecordStore })
      const values: Record<string, BloggerPostValueState> = {}
      for (const ref of refs) values[ref] = visibility.stateOf(ref)
      return { state: 'available', values, asOf: new Date().toISOString() }
    } catch {
      return { state: 'unavailable', reason: 'blogger-value-store-unavailable' }
    }
  },
  ensureHotTopicProof: async (input) => {
    const ensure = configuredIntelligenceSelfRuntime()?.ensureHotTopicProof
    if (ensure === undefined) return { state: 'unavailable', reason: 'hot-topic-proof-runtime-unavailable' }
    try {
      return await ensure(input)
    } catch (error) {
      return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
    }
  }
})

export const intelligenceReadPorts: IntelligenceReadPorts = Object.freeze({
  querySentimentSnapshot,
  querySentimentSeries,
  queryRelatedEvents,
  queryImpactTimeline,
  getEvidenceExcerpt,
  getSourceHealth,
  queryNewsSentiment,
  queryMonkeyHandoffEvents,
  queryMonkeyHandoffLeads,
  listItems,
  listRevisions,
  listLatestNewsSentiment,
  newsJudgementOf,
  decideItemTriggerSeverity,
  isNewsSeveritySource,
  queryBloggerPostMetrics: queryBloggerPostMetricsImpl,
  readBloggerGrowthAlerts: readBloggerGrowthAlertsImpl,
  queryMonkeySquadStatus: queryMonkeySquadStatusImpl,
  postNewsReadPort,
  postCandidateSourceReadPort,
  get readItem() {
    return configuredIntelligenceRuntime()?.reads.readItem
  },
  get newsRetentionTarget() {
    const store = configuredNewsRetentionStore()
    const newsTarget = store === undefined ? undefined : createNewsSentimentRetentionTarget(store)
    const handoffStore = configuredIntelligenceSelfRuntime()?.monkeyHandoffStore
    const handoffTarget = handoffStore === undefined ? undefined : createMonkeyHandoffRetentionTarget(handoffStore)
    const metricsStore = configuredIntelligenceSelfRuntime()?.bloggerMetricsStore
    const metricsTarget = metricsStore === undefined ? undefined : createBloggerMetricsRetentionTarget(metricsStore)
    const targets = [newsTarget, handoffTarget, metricsTarget].filter((target): target is RetainedStore => target !== undefined)
    if (targets.length === 0) return undefined
    if (targets.length === 1) return targets[0]
    return {
      retention: (input: Parameters<RetainedStore['retention']>[0]) => {
        let thinned = 0
        let deleted = 0
        let capped = false
        for (const target of targets) {
          const result = target.retention(input)
          thinned += result.thinned
          deleted += result.deleted
          capped = capped || result.capped === true
        }
        return { thinned, deleted, oldestKeptAtMs: null, capped }
      },
      note: (key: string, value: string) => {
        for (const target of targets) target.note(key, value)
      }
    }
  },
  get sourceProfileStore() {
    return configuredIntelligenceSelfRuntime()?.profileStore
  },
  get rawRecordStore() {
    return configuredIntelligenceSelfRuntime()?.rawRecordStore
  },
  get fetchText() {
    return configuredIntelligenceSelfRuntime()?.fetchText
  },
  get listMetricEvents() {
    return configuredIntelligenceSelfRuntime()?.pipeline.listMetricEvents ?? (() => [])
  },
  get pipeline() {
    return configuredIntelligenceSelfRuntime()?.pipeline
  },
  get sourcesService() {
    return configuredIntelligenceSelfRuntime()?.sourcesService
  },
  get translationService() {
    return configuredIntelligenceSelfRuntime()?.translationService
  },
  get retryItemAssessment() {
    const service = configuredIntelligenceSelfRuntime()?.service
    if (service === undefined) return undefined
    return async (input: Readonly<{ itemId: string }>) =>
      (await service.retryItemAssessment(input)) as unknown as Readonly<Record<string, unknown>>
  },
  get onSourceEnabledChanged() {
    return async (sourceId: string) => {
      if (sourceId === SQUARE_HOT_TOPICS_SOURCE_ID) await syncIntelligenceSquareHotTopics()
    }
  }
})

export const readBloggerGrowthAlerts: IntelligenceReadPorts['readBloggerGrowthAlerts'] = (input) =>
  intelligenceReadPorts.readBloggerGrowthAlerts(input)

export const queryMonkeySquadStatus: IntelligenceReadPorts['queryMonkeySquadStatus'] = () =>
  intelligenceReadPorts.queryMonkeySquadStatus()
