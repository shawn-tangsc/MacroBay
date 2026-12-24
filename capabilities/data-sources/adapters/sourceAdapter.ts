import type { AppendRawRecordInput } from '../schema/intelligenceRecord'
import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'

import type { MetricIntelligenceEventDraft } from '../schema/intelligenceMetricEvent'
import type { IntelligenceDataDomain, IntelligenceEventFamily, IntelligenceLayer } from '../schema/intelligenceLayer'

export type ParsedIntelligenceRecord = {
  externalId?: string
  sourceUrl?: string
  publishedAtRaw?: string
  publishedAt?: string
  title: string
  summary?: string
  bodyText: string
  bodyHash: string
  entities?: string[]
  symbols?: string[]
  vendorIncidentId?: string
  eventType: string
  severityHint?: 'info' | 'warning' | 'critical'
  metricEvents?: MetricIntelligenceEventDraft[]
  sourceMeta?: Record<string, unknown>
}

export type NormalizedIntelligenceItemDraft = {
  canonicalDedupeKey: string
  title: string
  summary?: string
  url?: string
  publishedAt?: string
  detectedAt: string
  entities?: string[]
  symbols?: string[]
  eventType: string
  severityHint?: 'info' | 'warning' | 'critical'
  clusterKey: string
  clusterType: 'announcement' | 'incident' | 'macro-event' | 'regulatory-event' | 'news-event'
  intelligenceLayer?: IntelligenceLayer
  dataDomain?: IntelligenceDataDomain
  eventFamily?: IntelligenceEventFamily
  eventSubtype?: string
  metricEventJson?: string
  impactHintJson?: string
  /**
   * Per-draft content hash. A metric payload that carries 365 days must not make every one of
   * them look "changed" whenever a single day's value moves, so a metric draft hashes its own
   * key/period/value instead of inheriting the whole payload's hash.
   */
  bodyHash?: string
}

export type IntelligenceAdapterError = {
  code: string
  message: string
  retryable?: boolean
}

export type IntelligenceSourceCollectInput = {
  config: IntelligenceSourceConfig
  runId: string
  fetchText?: (url: string) => Promise<string>
  fetchMetricTarget?: (target: import('./resolveMetricFetchTargets').MetricFetchTarget, sourceId: string) => Promise<string>
  /**
   * 采集前查询某个源去重键是否已经落过库（可选的读口）。给「要先知道哪些没见过、
   * 才去取详情」的源用；没注入时按「都未见」处理，写库那一步仍会按去重键挡掉重复。
   */
  isKnownDuplicate?: (sourceDedupeKey: string) => boolean
  /**
   * 已落库记录的去重键 → parserVersion（可选读口）。给需要在 parserVersion 升级后原地刷新旧 payload 的源用：
   * 未注入时沿用 `isKnownDuplicate` 的布尔语义（已存在即跳过）；注入后由适配器决定是否带 `refreshExisting` 重发。
   */
  existingRecordParserVersion?: (sourceDedupeKey: string) => string | undefined
  /**
   * 本来源已落库记录的最小引用（去重键 + parserVersion，可选读口）。给需要回填旧 parserVersion
   * payload 的源用：适配器可据此找出本轮主查询没覆盖到的旧记录（如分页窗口外的帖子）。
   */
  existingRecords?: () => readonly Readonly<{ sourceDedupeKey: string; parserVersion?: string }>[]
}

/** 适配器在一轮里部分失败（有产出、也有失败单元）时交回采集执行器的失败摘要。 */
export type IntelligenceSourcePartialFailure = Readonly<{
  failedCount: number
  total: number
  message: string
}>

export type IntelligenceSourceCollectOutcome = Readonly<{
  records: AppendRawRecordInput[]
  partialFailure?: IntelligenceSourcePartialFailure
  /**
   * 本轮「抓取成功但确实没有新条目」属于正常结果（如按账号轮询、不是每轮都有新帖的源）。
   * 未声明时沿用通用语义：有请求、零解析算 `collect.empty` 异常。
   */
  emptyIsNormal?: boolean
}>

export type IntelligenceSourceAdapter = {
  adapterType: IntelligenceSourceConfig['adapterType']
  parserVersion: string
  supportedSourceIds: string[]
  collect: (input: IntelligenceSourceCollectInput) => Promise<AppendRawRecordInput[]>
  /**
   * 可选的带结局采集口：本轮既有成功产出、又有部分失败时，把失败单元摘要一起带出来。
   * 采集执行器优先走它；只实现 `collect` 的适配器按无部分失败处理（向后兼容）。
   */
  collectDetailed?: (input: IntelligenceSourceCollectInput) => Promise<IntelligenceSourceCollectOutcome>
  parseRawRecord: (input: {
    config: IntelligenceSourceConfig
    rawRecord: AppendRawRecordInput & { rawRecordId?: string }
  }) => ParsedIntelligenceRecord
  normalizeParsedItem: (input: {
    config: IntelligenceSourceConfig
    parsed: ParsedIntelligenceRecord
    rawRecordId: string
    detectedAt: string
  }) => NormalizedIntelligenceItemDraft
  normalizeParsedItems?: (input: {
    config: IntelligenceSourceConfig
    parsed: ParsedIntelligenceRecord
    rawRecordId: string
    detectedAt: string
  }) => NormalizedIntelligenceItemDraft[]
}

export function createAdapterError(code: string, message: string, retryable = false): IntelligenceAdapterError {
  return { code, message, retryable }
}
