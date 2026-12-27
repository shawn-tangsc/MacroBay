import type { PostSourcePackReason } from './postSourcePack'

/** §9.45.4 统一证据读口的三种结果；读不到与指纹不一致分开。 */
export const POST_ANALYSIS_EVIDENCE_STATUSES = ['ok', 'unavailable', 'failed'] as const
export type PostAnalysisEvidenceStatus = typeof POST_ANALYSIS_EVIDENCE_STATUSES[number]

export type PostAnalysisEvidence = Readonly<{
  sourceRef: string
  status: PostAnalysisEvidenceStatus
  reason: PostSourcePackReason | null
  title: string | null
  publishedAt: string | null
  /** 读取/冻结证据的时刻（sourcePack 的 fetchedAt 用这个，不拿写稿时刻冒充）。 */
  fetchedAt: string
  content: string | null
  data: Readonly<Record<string, unknown>> | null
}>

export type PostAnalysisEvidenceReader = (
  sourceRef: string
) => Promise<PostAnalysisEvidence> | PostAnalysisEvidence

/** 内部分析四来源的规范前缀；热点候选也是 sourceKind='analysis'，但以 square-hot-topic: 开头，不算内部来源。 */
export const INTERNAL_ANALYSIS_SOURCE_REF_PREFIXES = [
  'analysis-run:',
  'analysis-series:',
  'calendar-interpretation:',
  'calendar-broadcast:'
] as const

export function isInternalAnalysisSourceRef(sourceRef: string | undefined): boolean {
  return sourceRef !== undefined && INTERNAL_ANALYSIS_SOURCE_REF_PREFIXES.some((prefix) => sourceRef.startsWith(prefix))
}

/**
 * event-watch 侧应提供的公开只读证据函数（经 `readPorts.get('event-watch')` 取，晚绑定）。
 * 解读按生成器同一信封构造重算 hash；播报读首发布快照；未接线时本线给 archive-unavailable。
 */
export type PostAnalysisEvidenceEventWatchPort = Readonly<{
  readCalendarInterpretationEvidence?: (input: Readonly<{
    eventKey: string
    dataKey: string
    locale: 'zh-CN'
  }>) => PostAnalysisEvidence | Promise<PostAnalysisEvidence>
  readCalendarBroadcastEvidence?: (input: Readonly<{
    eventKey: string
    scheduledAt: string
  }>) => PostAnalysisEvidence | Promise<PostAnalysisEvidence>
}>

let currentReader: PostAnalysisEvidenceReader | undefined

export function setPostAnalysisEvidenceReader(reader: PostAnalysisEvidenceReader | undefined): void {
  currentReader = reader
}

export function currentPostAnalysisEvidenceReader(): PostAnalysisEvidenceReader | undefined {
  return currentReader
}
