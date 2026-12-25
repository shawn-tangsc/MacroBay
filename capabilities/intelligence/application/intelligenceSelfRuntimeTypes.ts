import type { NewsSentimentQuery } from '../schema/newsSentiment'
import type { BloggerFeedQuery, BloggerFeedView } from '../contracts/bloggerPosts'
import type { IntelligenceIpcServicePorts } from '../ipc/registerIntelligenceIpc'
import type { IntelligenceReadPort } from '../public-query/intelligenceReadPort'
import type { NewsSentimentStorageReason } from '../contracts/newsSentimentStorage'
import type { MonkeyHandoffRecord, MonkeyHandoffWriteRecord } from '../contracts/monkeyHandoff'
import type { NewsSentimentStore } from '../news-sentiment/newsSentimentStore'
import type { IntelligenceSourcesService, SourceProfileStore } from '@capabilities/data-sources'
import type { createIntelligencePipeline, createIntelligenceTranslationService, createRawRecordStore } from '@capabilities/data-sources'
import type { createRuntimeNewsItemReader } from '../store/pipelineSnapshotNewsItemReader'
import type { createIntelligenceService } from './intelligenceService'
import type { createWorkLogNewsJudgement } from '../news-sentiment/workLogNewsJudgementInjection'
import type { MonkeyHandoffStore } from '../store/monkeyHandoffStore'
import type { createSquareHotTopicsJob } from '../square-hot-topics/squareHotTopicsJob'
import type { MonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import type { NewsMaterialStore } from '../store/newsMaterialStore'
import type { NewsInterestProfile } from '../contracts/newsInterestProfile'
import type { MonkeyPostValueStore } from '../store/monkeyPostValueStore'
import type { BloggerMetricsStore } from '../store/bloggerMetricsStore'
import type { EnsureHotTopicProofInput, EnsureHotTopicProofResult } from '../contracts/hotTopicProof'

export type IntelligenceSelfRuntime = Readonly<{
  pipeline: ReturnType<typeof createIntelligencePipeline>
  /** 舆情正文补全与评分作业的依赖（每次现取，库重建后仍指向新服务）。 */
  newsSentimentJobs: () => Readonly<{
    enrichItems: (input: { itemIds?: string[]; limit?: number }) => Promise<Readonly<{
      processed: number; available: number; tooShort: number; failed: number; skipped: number
    }>>
    scoreItems: (input: { itemIds?: string[]; limit?: number; rebuild?: boolean; suppressArrivalNotices?: boolean }) => Promise<Readonly<{
      processed: number; model: number; rules: number; skipped: number; unjudged: number
    }>>
  }> | undefined
  service: ReturnType<typeof createIntelligenceService>
  sourcesService: IntelligenceSourcesService
  profileStore: SourceProfileStore
  newsStore: () => NewsSentimentStore | undefined
  /** 申猴 → 辰龙 交接记录库（独立 SQLite；打不开时 undefined，读写显式失败）。 */
  monkeyHandoffStore: MonkeyHandoffStore | undefined
  /** 唯一写入出口：确定性 upsert（同 eventKey 幂等升级）→ 发布最小指针事件。 */
  upsertMonkeyHandoff: (input: MonkeyHandoffWriteRecord) => Promise<MonkeyHandoffRecord>
  storageReason: () => NewsSentimentStorageReason | undefined
  readPort: IntelligenceReadPort
  reads: {
    listItems: () => ReturnType<ReturnType<typeof createIntelligencePipeline>['listItems']>
    readItem: ReturnType<typeof createRuntimeNewsItemReader>
    listRevisions: () => ReturnType<ReturnType<typeof createIntelligencePipeline>['listRevisions']>
    latestNewsSentiment: (itemId: string, asOf: string) => ReturnType<NewsSentimentStore['getLatestSentiment']>
    queryNewsSentiment?: { query: (input: NewsSentimentQuery) => Promise<unknown> }
    readBloggerFeed: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
    newsJudgementOf: (itemId: string) => ReturnType<ReturnType<typeof createWorkLogNewsJudgement>>
    evidence: IntelligenceReadPort
    getSourceHealth: IntelligenceReadPort['getSourceHealth']
  }
  ipc: IntelligenceIpcServicePorts
  squareHotTopicsJob?: ReturnType<typeof createSquareHotTopicsJob>
  /** #85 旧热点候选一次性补证口（仅内部能力端口，不进读者 UI）。 */
  ensureHotTopicProof?: (input: EnsureHotTopicProofInput) => Promise<EnsureHotTopicProofResult>
  /** 每日摘要的只读投影：素材库（每次现取）、lead 判定库（含否）、关注画像（现读盘）。 */
  newsMaterialStore: () => NewsMaterialStore | undefined
  leadJudgmentStore: MonkeyLeadJudgmentStore | undefined
  /** 博主帖「信息价值」判定库（r55 §十二）：读口/闸门/清理共用这一份；打不开时为 undefined。 */
  bloggerValueStore: MonkeyPostValueStore | undefined
  /** 博主帖计数时间序列库（2026-12-25）：打不开时为 undefined，采样跳过、读口报 unavailable。 */
  bloggerMetricsStore: BloggerMetricsStore | undefined
  readInterestProfile: () => NewsInterestProfile
  /** 供装配层注册缓存/保留期时复用的同一份实例（不新建第二份）。 */
  translationService: ReturnType<typeof createIntelligenceTranslationService>
  rawRecordStore: ReturnType<typeof createRawRecordStore>
  /** 带凭据的取文出口：日历/宏观能力经读口复用同一份 profile/credential 存储，不另建一套。 */
  fetchText: (url: string, sourceId: string) => Promise<string>
}>
