import type { DatabaseSync } from 'node:sqlite'

/** 写点内容扩展：能力内容由装配注册，平台只负责版本、幂等与事务。 */
export type WorkLogBriefingContent = Readonly<{
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export type WorkLogBriefingLatest = Readonly<{
  titleParams?: Readonly<Record<string, unknown>> | string | null
  payload?: Readonly<Record<string, unknown>> | string | null
}>

export type WorkLogBriefingRecord = Readonly<{
  actorKey: string
  workKey: string
  occurredAt: string
  detailRef: Readonly<Record<string, unknown>>
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export type WorkLogSummaryInput = Readonly<{
  eventKind: 'ai-action' | 'rule-trigger' | 'work'
  status: string
  triggerKey?: string | null
  reasonCode?: string | null
  failureCode?: string | null
}>

export type WorkLogSummaryOf = (input: WorkLogSummaryInput) => string | undefined

export type WorkLogWebBackfillInput = Readonly<{
  action: 'consensus' | 'release-time' | 'official-source'
  objectKey: string
  occurredAt: string
  state: 'done' | 'failed'
  reasonCode?: string
  domain?: string
  push?: Readonly<{ state: string; decision?: string; reason: string }>
  groupName?: string
  measure?: string
  value?: string
}>

export type WorkLogInterpretationInput = Readonly<{
  eventKey: string
  dataKey: string
  occurredAt: string
  object?: string
}>

export type WorkLogBroadcastEntry = Readonly<{
  batchId: string
  occurredAt: string
  failureCode?: string
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export type WorkLogBroadcastBackfillEntry = Readonly<{
  key: string
  occurredAt: string
  failureCode?: string
  content?: Readonly<{
    titleParams?: Readonly<Record<string, string | number>>
    payload?: Readonly<Record<string, unknown>>
  }>
}>

export type WorkLogBroadcastBackfillWindow = Readonly<{
  limit: number
  scanned: number
  oldestAt?: string | null
}>

export type WorkLogEventWatchWritePoints = Readonly<{
  broadcastSaved: (entry: WorkLogBroadcastEntry) => boolean
  backfillBusinessRows: (
    kind: 'broadcast',
    entries: readonly WorkLogBroadcastBackfillEntry[],
    window?: WorkLogBroadcastBackfillWindow
  ) => number
  webBackfillRecorded: (input: WorkLogWebBackfillInput) => boolean
  interpretationRecorded: (input: WorkLogInterpretationInput) => boolean
}>

export type WorkLogWritePointExtension = Readonly<{
  objectOf?: (triggerKey: string | null | undefined) => string | undefined
  summaryOf?: WorkLogSummaryOf
  ruleContentOf?: (input: Readonly<{
    database: DatabaseSync
    ledgerId?: string
    triggerRuleId: string
  }>) => Readonly<{ object?: string; summary?: string }> | undefined
  refusalContentOf?: (input: Readonly<{
    triggerKey: string
    errorCode: string
    moduleId?: string | null
    refusalId: string
    occurredAt: string
  }>) => Readonly<{
    titleParams?: Readonly<Record<string, string>>
    payload?: Readonly<Record<string, unknown>>
  }> | undefined
  briefing?: Readonly<{
    buildRecord: (input: Readonly<{
      key: string
      occurredAt: string
      content?: WorkLogBriefingContent
    }>) => WorkLogBriefingRecord
    writeDecision: (latest: WorkLogBriefingLatest | undefined) => 'write' | 'repair' | 'skip'
  }>
  eventWatch?: WorkLogEventWatchWritePoints
}>

let extension: WorkLogWritePointExtension | undefined

export function registerWorkLogWritePointExtension(next: WorkLogWritePointExtension): void {
  extension = Object.freeze({ ...next })
}

export function currentWorkLogWritePointExtension(): WorkLogWritePointExtension | undefined {
  return extension
}

export function resetWorkLogWritePointExtensionForTests(): void {
  extension = undefined
}
