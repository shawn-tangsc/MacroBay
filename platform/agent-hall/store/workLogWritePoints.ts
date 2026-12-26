import type { DatabaseSync } from 'node:sqlite'

import { appendVersioned } from '@platform/agent-hall/runtime/versionedAppend'
import {
  WORK_LOG_UNIFIED_EVENT_KIND,
  unifiedWriteStatusOf,
  type WorkLogAiActionStatus,
  type WorkLogEntryInput,
  type WorkLogRuleTriggerStatus
} from '@platform/agent-hall/contracts/workLog'
import type { WorkLogStore } from './workLogStoreFactory'
import { runContentOf } from '@platform/agent-hall/contracts/workLogRunContent'
import { titleKeyOf, workLogActorForAnalysisRun, workLogActorForTrigger } from '@platform/agent-hall/contracts/workLogActorResolution'
import { withWorkLogActivity } from '@platform/agent-hall/runtime/workLogActivityWindow'
import { hasWorkRecordRow as hasWorkLogRow } from '@platform/agent-hall/store/workLogHelpers'
import { hasWorkLogStatus, inheritedWorkLogObjectOf, nextWorkLogRevision } from '@platform/agent-hall/store/workLogWriteAux'
import { analysisWorkKeyForRun, readAnalysisRunFacts } from '@platform/ai/analysis-run/store/workLogRunFacts'
import {
  currentWorkLogWritePointExtension,
  type WorkLogBriefingContent,
  type WorkLogBriefingLatest
} from '../contracts/workLogWritePointExtension'

export { workLogActorForTrigger } from '@platform/agent-hall/contracts/workLogActorResolution'

type AppendActionInput = Readonly<{
  actorKey: string
  status: WorkLogAiActionStatus
  workKey: string
  occurredAt: string
  recordedAt: string
  detailRef: Readonly<Record<string, unknown>>
  moduleId?: string | null
  triggerKey?: string | null
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
  titleKeySuffix?: string
}>

export type WorkLogWritePoints = Readonly<{
  triggerDecided: (input: Readonly<{
    ledgerRowId: string
    triggerKey: string
    decision: 'queued' | 'skipped' | 'recorded'
    reasonCode: string
    createdAt: string
    moduleId?: string | null
    analysisRunId?: string | null
    object?: string
    summary?: string
  }>) => boolean
  runLogRowFor: (
    runId: string,
    status: 'running' | 'succeeded' | 'failed' | 'abandoned',
    summary?: Readonly<Record<string, unknown>>
  ) => RunLogRow | undefined
  refusalRecorded: (input: Readonly<{
    refusalId: string
    triggerKey: string
    occurredAt: string
    errorCode: string
    moduleId?: string | null
  }>) => boolean
  briefingSaved: (entry: Readonly<{ key: string; occurredAt: string; content?: WorkLogBriefingContent }>) => boolean
  broadcastSaved: (entry: Readonly<{
    batchId: string
    occurredAt: string
    failureCode?: string
    titleParams?: Readonly<Record<string, string | number>>
    payload?: Readonly<Record<string, unknown>>
  }>) => boolean
  webBackfillRecorded: (entry: Readonly<{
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
  }>) => boolean
  interpretationRecorded: (entry: Readonly<{
    eventKey: string
    dataKey: string
    occurredAt: string
    object?: string
  }>) => boolean
  backfillBusinessRows: (
    kind: 'briefing' | 'broadcast',
    entries: readonly Readonly<{
      key: string
      occurredAt: string
      failureCode?: string
      content?: WorkLogBriefingContent
    }>[],
    window?: Readonly<{ limit: number; scanned: number; oldestAt?: string | null }>
  ) => number
}>

export type RunLogRow = Readonly<{
  actorKey: string
  workKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  payload?: Readonly<Record<string, unknown>>
  moduleId: string | null
  detailRef: Readonly<Record<string, unknown>>
  startedAt: string | null
  queuedAt: string
  alreadyHasStatus: boolean
}>

function briefingContentOf(record: Readonly<{
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>): WorkLogBriefingContent | undefined {
  if (record.titleParams === undefined && record.payload === undefined) return undefined
  return {
    ...(record.titleParams === undefined ? {} : { titleParams: record.titleParams }),
    ...(record.payload === undefined ? {} : { payload: record.payload })
  }
}

function missingExtension(): never {
  throw new Error('work-log-write-point-extension-unconfigured')
}

export function createWorkLogWritePoints(input: Readonly<{
  database: DatabaseSync
  workLog: WorkLogStore
  newsJudgementOf?: (itemId: string) => unknown
}>): WorkLogWritePoints {
  const { database, workLog, newsJudgementOf } = input
  const extension = currentWorkLogWritePointExtension()

  function baseOf(input: Readonly<{
    actorKey: string
    workKey: string
    occurredAt: string
    recordedAt: string
    detailRef: Readonly<Record<string, unknown>>
    moduleId?: string | null
    status: string
    triggerKey?: string | null
    titleKeySuffix?: string
  }>) {
    const titleKey = titleKeyOf(input.actorKey, input.titleKeySuffix ?? '.aiAction')
    const objectValue = extension?.objectOf?.(input.triggerKey) ?? inheritedWorkLogObjectOf(database, input.workKey)
    const object = objectValue
    const summary = extension?.summaryOf?.({
      eventKind: 'ai-action',
      status: input.status,
      ...(input.triggerKey === undefined ? {} : { triggerKey: input.triggerKey })
    })
    return {
      titleKey,
      base: {
        workKey: input.workKey,
        actorKey: input.actorKey,
        occurredAt: input.occurredAt,
        recordedAt: input.recordedAt,
        detailRef: input.detailRef,
        moduleId: input.moduleId ?? null,
        ...(object === undefined ? {} : { titleParams: { object } }),
        ...(summary === undefined ? {} : { payload: { summary } })
      }
    }
  }

  function appendAction(input: AppendActionInput): boolean {
    const derived = baseOf({ ...input, status: input.status, triggerKey: input.triggerKey ?? null, titleKeySuffix: input.titleKeySuffix })
    const titleKey = derived.titleKey
    if (titleKey === undefined) return false
    const base = {
      ...derived.base,
      ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
      ...(input.payload === undefined ? {} : { payload: input.payload })
    }
    const row = {
      ...base,
      revision: nextWorkLogRevision(database, input.workKey),
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      status: unifiedWriteStatusOf(input.status),
      titleKey,
      triggerRuleId: null
    } satisfies WorkLogEntryInput
    appendVersioned(workLog, row, () => row.payload, { throwOnFailure: true })
    return true
  }

  function appendRuleTrigger(input: Readonly<{
    actorKey: string
    status: WorkLogRuleTriggerStatus
    workKey: string
    occurredAt: string
    recordedAt: string
    detailRef: Readonly<Record<string, unknown>>
    triggerRuleId: string
    moduleId?: string | null
    object?: string
    summary?: string
  }>): boolean {
    const titleKey = titleKeyOf(input.actorKey, '.ruleTrigger')
    if (titleKey === undefined) return false
    const { base } = baseOf({ ...input, triggerKey: input.triggerRuleId })
    const ruleContent = extension?.ruleContentOf?.({
      database,
      ...(typeof input.detailRef.ledgerId === 'string' ? { ledgerId: input.detailRef.ledgerId } : {}),
      triggerRuleId: input.triggerRuleId
    })
    const object = input.object ?? ruleContent?.object ?? (typeof base.titleParams?.object === 'string' ? base.titleParams.object : undefined)
    const summary = input.summary ?? ruleContent?.summary ?? extension?.summaryOf?.({
      eventKind: 'rule-trigger', status: input.status, triggerKey: input.triggerRuleId
    })
    const row = {
      ...base,
      revision: nextWorkLogRevision(database, input.workKey),
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      status: unifiedWriteStatusOf(input.status),
      titleKey,
      triggerRuleId: input.triggerRuleId,
      ...(object === undefined ? {} : { titleParams: { object } }),
      ...(summary === undefined ? {} : { payload: { summary } })
    } satisfies WorkLogEntryInput
    appendVersioned(workLog, row, () => row.payload, { throwOnFailure: true })
    return true
  }

  function triggerDecided(value: Parameters<WorkLogWritePoints['triggerDecided']>[0]): boolean {
    const actorKey = workLogActorForTrigger(value.triggerKey, value.moduleId)
    if (actorKey === undefined) return false
    const workKey = `trigger:${value.ledgerRowId}`
    if (hasWorkLogStatus(database, workKey, value.decision)) return false
    return appendRuleTrigger({
      actorKey,
      status: value.decision,
      workKey,
      occurredAt: value.createdAt,
      recordedAt: value.createdAt,
      detailRef: { ledgerId: value.ledgerRowId, reasonCode: value.reasonCode, ...(value.analysisRunId ? { runId: value.analysisRunId } : {}) },
      triggerRuleId: value.triggerKey,
      moduleId: value.moduleId ?? null,
      ...(value.object === undefined ? {} : { object: value.object }),
      ...(value.summary === undefined ? {} : { summary: value.summary })
    })
  }

  function runLogRowFor(
    runId: string,
    status: 'running' | 'succeeded' | 'failed' | 'abandoned',
    summary?: Readonly<Record<string, unknown>>
  ): RunLogRow | undefined {
    const run = readAnalysisRunFacts(database, runId)
    if (run === undefined) return undefined
    const author = workLogActorForAnalysisRun(run)
    const actorKey = author === null || author === undefined
      ? workLogActorForTrigger(run.triggerKey, run.moduleId)
      : author.actorKey
    if (actorKey === undefined) return undefined
    const workKey = analysisWorkKeyForRun(database, runId)
    const titleKey = author === null || author === undefined
      ? titleKeyOf(actorKey, '.aiAction')
      : author.titleKey
    if (titleKey === undefined) return undefined
    const content = runContentOf({
      database, runId, status, triggerKey: run.triggerKey,
      queuedAt: run.queuedAt,
      ...(summary === undefined ? {} : { summary }),
      ...(newsJudgementOf === undefined ? {} : { newsJudgementOf })
    })
    const objectValue = extension?.objectOf?.(run.triggerKey) ?? inheritedWorkLogObjectOf(database, workKey)
    const titleParams: Readonly<Record<string, string | number | boolean | null>> | undefined =
      content?.titleParams ?? (objectValue === undefined ? undefined : { object: objectValue })
    return {
      actorKey,
      workKey,
      titleKey,
      ...(titleParams === undefined ? {} : { titleParams }),
      ...(content?.payload === undefined ? {} : { payload: content.payload }),
      moduleId: run.moduleId,
      detailRef: { runId },
      startedAt: run.startedAt,
      queuedAt: run.queuedAt,
      alreadyHasStatus: hasWorkLogStatus(database, workKey, status)
    }
  }

  function businessRow(entry: Readonly<{
    key: string
    actorKey: string
    occurredAt: string
    detailRef: Readonly<Record<string, unknown>>
    failureCode?: string
    content?: WorkLogBriefingContent
    appendRevision?: boolean
    titleKeySuffix?: string
  }>): boolean {
    try {
      if (entry.appendRevision !== true && hasWorkLogRow(database, entry.key)) return false
      return appendAction({
        actorKey: entry.actorKey,
        status: entry.failureCode === undefined ? 'succeeded' : 'failed',
        workKey: entry.key,
        occurredAt: entry.occurredAt,
        recordedAt: entry.occurredAt,
        detailRef: entry.detailRef,
        ...(entry.content?.titleParams === undefined ? {} : { titleParams: entry.content.titleParams }),
        ...(entry.content?.payload === undefined ? {} : { payload: entry.content.payload }),
        ...(entry.titleKeySuffix === undefined ? {} : { titleKeySuffix: entry.titleKeySuffix })
      })
    } catch (error) {
      console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey: entry.key, message: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  return Object.freeze({
    triggerDecided,
    runLogRowFor,
    refusalRecorded: (value) => {
      const actorKey = workLogActorForTrigger(value.triggerKey, value.moduleId)
      if (actorKey === undefined) return false
      const workKey = `refused:${value.refusalId}`
      const content = extension?.refusalContentOf?.({
        triggerKey: value.triggerKey,
        errorCode: value.errorCode,
        moduleId: value.moduleId,
        refusalId: value.refusalId,
        occurredAt: value.occurredAt
      })
      return appendAction({
        actorKey,
        status: 'refused',
        workKey,
        occurredAt: value.occurredAt,
        recordedAt: value.occurredAt,
        detailRef: { refusalId: value.refusalId, failureCode: value.errorCode },
        moduleId: value.moduleId ?? null,
        ...(content === undefined ? {} : { titleParams: content.titleParams }),
        ...(content?.payload === undefined ? {} : { payload: content.payload })
      })
    },
    briefingSaved: (entry) => {
      const briefing = extension?.briefing ?? missingExtension()
      const record = briefing.buildRecord({
        key: entry.key, occurredAt: entry.occurredAt,
        ...(entry.content === undefined ? {} : { content: entry.content })
      })
      return withWorkLogActivity({ actorKey: record.actorKey, workKey: record.workKey, step: 'persisting' }, () => {
        const decision = briefing.writeDecision(workLog.detail(record.workKey).items.at(-1) as WorkLogBriefingLatest | undefined)
        if (decision === 'skip') return false
        return businessRow({
          key: record.workKey, actorKey: record.actorKey, occurredAt: record.occurredAt, detailRef: record.detailRef,
          ...(decision === 'repair' ? { appendRevision: true } : {}),
          ...(briefingContentOf(record) === undefined ? {} : { content: briefingContentOf(record) })
        })
      })
    },
    webBackfillRecorded: (input) => (extension?.eventWatch ?? missingExtension()).webBackfillRecorded(input),
    interpretationRecorded: (input) => (extension?.eventWatch ?? missingExtension()).interpretationRecorded(input),
    broadcastSaved: (entry) => (extension?.eventWatch ?? missingExtension()).broadcastSaved(entry),
    backfillBusinessRows: (kind, entries, window) => {
      if (kind === 'broadcast') {
        return (extension?.eventWatch ?? missingExtension()).backfillBusinessRows('broadcast', entries, window)
      }
      const briefing = extension?.briefing ?? missingExtension()
      let written = 0
      for (const entry of entries) {
        const record = briefing.buildRecord({
          key: entry.key, occurredAt: entry.occurredAt,
          ...(entry.content === undefined ? {} : { content: entry.content })
        })
        if (hasWorkLogRow(database, record.workKey)) continue
        const content = briefingContentOf(record)
        if (businessRow({
          key: record.workKey, actorKey: record.actorKey, occurredAt: record.occurredAt, detailRef: record.detailRef,
          ...(content === undefined ? {} : { content })
        })) written += 1
      }
      if (window !== undefined && window.scanned >= window.limit) {
        console.warn('MI_WORK_LOG_BACKFILL_WINDOW_REACHED', {
          kind: 'briefing', scanned: window.scanned, limit: window.limit, oldestAt: window.oldestAt ?? null
        })
      }
      return written
    }
  })
}

export { withWorkRecordTransaction as withWorkLogTransaction } from '@platform/agent-hall/store/workLogHelpers'
