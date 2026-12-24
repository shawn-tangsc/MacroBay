export type RawPayloadFormat = 'json' | 'html' | 'rss-item' | 'text'

export type RawPayloadRefType = 'inline' | 'file' | 'compressed-file'

export type RawProcessingState =
  | 'received'
  | 'parsed'
  | 'normalized'
  | 'ignored'
  | 'failed'
  | 'dead-letter'

export type IntelligenceIgnoredReasonCode =
  | 'focus-market-disabled'
  | 'scope-not-matched'
  | 'classification-confidence-low'
  | 'duplicate-known-item'
  | 'noise-policy-filtered'
  | 'payload-too-large'
  | 'parser-unsupported-shape'
  | 'source-not-implemented'
  | 'opinion-material-only'

export type IgnoredRawRecordAudit = {
  ignoredReasonCode: IntelligenceIgnoredReasonCode
  classifierVersion: string
  classifierNotes?: string
}

export type RawStorageTier = 'hot' | 'warm' | 'cold'

export type RawArchiveStatus = 'none' | 'queued' | 'archived' | 'failed'

export type RawProcessingOwner = 'generic-intelligence' | 'macro-calendar'

export type RawIntelligenceRecord = {
  rawRecordId: string
  sourceId: string
  runId: string
  externalId?: string
  sourceUrl?: string
  publishedAtRaw?: string
  publishedAt?: string
  detectedAt: string
  payloadFormat: RawPayloadFormat
  payloadRefType: RawPayloadRefType
  payloadBody?: string
  payloadFileRef?: string
  payloadCodec?: 'plain' | 'gzip' | 'zstd'
  payloadSizeBytes?: number
  payloadHash: string
  payloadMetaJson?: string
  sourceDedupeKey: string
  processingOwner: RawProcessingOwner
  processingState: RawProcessingState
  parserVersion: string
  errorMessage?: string
  storageTier: RawStorageTier
  archiveStatus: RawArchiveStatus
}

export type SafeRawRecordSummary = Omit<RawIntelligenceRecord, 'payloadBody' | 'payloadFileRef'>

export type AppendRawRecordInput = Omit<
  RawIntelligenceRecord,
  'rawRecordId' | 'detectedAt' | 'processingOwner' | 'processingState' | 'storageTier' | 'archiveStatus'
> & {
  detectedAt?: string
  processingOwner?: RawProcessingOwner
  processingState?: RawProcessingState
  storageTier?: RawStorageTier
  archiveStatus?: RawArchiveStatus
  /**
   * 采集器声明：若同 `(sourceId, sourceDedupeKey)` 已有旧 parserVersion 的记录，用本次内容原地刷新该条
   * （不新增条目、去重键不变、状态回到 received）。只有采集写路径消费；store 的普通 append 忽略。
   */
  refreshExisting?: boolean
}

/**
 * 事件簇与条目形状（`IntelligenceEventCluster`、`IntelligenceItem`）**不在本文件**：
 * G11-5（2026-12-19）按符号切开，判读侧形状在
 * `capabilities/intelligence/schema/intelligenceItem.ts` 唯一一份。
 * 采集侧只产出下面的原始记录与条目修订。
 */

export type IntelligenceItemRevisionKind = 'initial' | 'update' | 'correction' | 'resolution'

/**
 * 条目修订（记录层版本号，不是判读结论）：留在 data-sources 是对的——
 * `application/revisionResolver.ts` 在采集落库时产出它，`adapters/rssPoller.ts` 直接调用。
 * 判读侧的 `IntelligenceItem` / `IntelligenceEventCluster` 在
 * `capabilities/intelligence/schema/intelligenceItem.ts`，两处形状不要合并。
 */
export type IntelligenceItemRevision = {
  revisionId: string
  itemId: string
  previousRevisionId?: string
  revisionKind: IntelligenceItemRevisionKind
  publishedAt?: string
  detectedAt: string
  title?: string
  summary?: string
  payloadDiffJson?: string
  revisionVersion: string
}
