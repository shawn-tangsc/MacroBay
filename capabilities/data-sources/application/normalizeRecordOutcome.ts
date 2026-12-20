import type { IgnoredRawRecordAudit, RawIntelligenceRecord } from '../schema/intelligenceRecord'
import {
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB
} from '../contracts/jobIds'

/** 一条原始记录归一化的落点：产出了条目、被判忽略、或解析完什么也没产出。 */
export type NormalizedRecordOutcome = 'processed' | 'ignored' | 'normalized'

/**
 * 一条原始记录的结局与随之要入队的下游作业（从 `intelligencePipeline` 搬出来，纯搬移）。
 *
 * 三条结局都会把原始记录移出待办（`markNormalized` / `markIgnored`）；「产出条目」的还要把
 * 评估、聚合、翻译入队，新闻源再加抓正文。判断与入队必须写在一处，否则新增一个下游作业时
 * 很容易只改了一条路径。
 */
export function settleNormalizedRecord(input: Readonly<{
  rawRecord: Pick<RawIntelligenceRecord, 'rawRecordId' | 'sourceId'>
  store: Readonly<{
    markNormalized: (rawRecordId: string) => unknown
    markIgnored: (rawRecordId: string, audit: IgnoredRawRecordAudit) => unknown
  }>
  recordProcessed: boolean
  ignoredAudit?: Readonly<{
    ignoredReasonCode?: IgnoredRawRecordAudit['ignoredReasonCode']
    eventSubtype?: string
  }>
  newsSourceIds: readonly string[]
  classifierVersion: string
  enqueue: (jobId: string) => void
}>): NormalizedRecordOutcome {
  if (input.recordProcessed) {
    input.store.markNormalized(input.rawRecord.rawRecordId)
    input.enqueue(INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB)
    input.enqueue(INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB)
    input.enqueue(INTELLIGENCE_TRANSLATE_ITEMS_JOB)
    if (input.newsSourceIds.includes(input.rawRecord.sourceId)) {
      input.enqueue(INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB)
    }
    return 'processed'
  }
  if (input.ignoredAudit?.ignoredReasonCode) {
    input.store.markIgnored(input.rawRecord.rawRecordId, {
      ignoredReasonCode: input.ignoredAudit.ignoredReasonCode,
      classifierVersion: input.classifierVersion,
      classifierNotes: input.ignoredAudit.eventSubtype
    })
    return 'ignored'
  }
  input.store.markNormalized(input.rawRecord.rawRecordId)
  return 'normalized'
}