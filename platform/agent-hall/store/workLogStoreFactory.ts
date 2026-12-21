import type { DatabaseSync } from 'node:sqlite'

import {
  createWorkLogStoreCore,
  type WorkLogStoreCore,
  type WorkLogStoreCoreOptions
} from './workLogStoreCore'
import type { AgentHallAppendedPayload as WorkLogAppendedPayload } from '../runtime/events'
import type {
  WorkLogCompletenessReport, WorkLogDetail, WorkLogListItem, WorkLogPage
} from '../read/workLogShapes'
import type { WorkLogActorStatus, WorkLogAppendedEntry, WorkLogEntryInput, WorkLogEventKind } from '../contracts/workLog'
import {
  currentWorkLogStoreExtension,
  type WorkLogDetailReaders
} from '../contracts/workLogStoreExtension'

export type WorkLogStoreOptions = Readonly<{
  newsJudgementOf?: (itemId: string) => unknown
  isDeepReviewTransferred?: (runId: string) => boolean
  readerTimeZoneOf?: () => string
  emitAppended?: (payload: WorkLogAppendedPayload) => void
}>

export type WorkLogStore = Omit<WorkLogStoreCore, 'detail'> &
  Readonly<{
    setInterpretationBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void
    setAnalysisBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => WorkLogDetail['analysisBody']) => void
    setDetailReaders?: (readers: WorkLogDetailReaders) => void
    appendWorkLog: (entry: WorkLogEntryInput) => WorkLogAppendedEntry
    statusSummary: (input?: { since?: string }) => readonly WorkLogActorStatus[]
    completeness: (input?: { cutoff?: string }) => WorkLogCompletenessReport
    list: (input?: Readonly<{
      afterSeq?: number | null
      beforeSeq?: number | null
      limit?: number
      actorKeys?: readonly string[]
      eventKinds?: readonly WorkLogEventKind[]
      reportableOnly?: boolean
      homeSentinels?: boolean
      includeUnproductive?: boolean
    }>) => WorkLogPage
    detail: (workKey: string) => WorkLogDetail
  }>

export function createWorkLogStore(database: DatabaseSync, options: WorkLogStoreOptions = {}): WorkLogStore {
  const extension = currentWorkLogStoreExtension()
  const detailController = extension?.configureDetail?.(database)
  let detailReaders: WorkLogDetailReaders = Object.freeze({
    ...(options.newsJudgementOf === undefined ? {} : { newsJudgementOf: options.newsJudgementOf }),
    ...(options.isDeepReviewTransferred === undefined ? {} : { isDeepReviewTransferred: options.isDeepReviewTransferred })
  })
  const coreOptions: WorkLogStoreCoreOptions = {
    ...(options.emitAppended === undefined ? {} : { emitAppended: options.emitAppended }),
    isDeepReviewTransferred: (runId) => detailReaders.isDeepReviewTransferred?.(runId) === true,
    ...(options.readerTimeZoneOf === undefined ? {} : { readerTimeZoneOf: options.readerTimeZoneOf }),
    decorateDetail: (base, workKey) => extension?.decorateDetail?.({
      database, detail: base, workKey, readers: detailReaders
    }) ?? base
  }
  const base: WorkLogStoreCore = createWorkLogStoreCore(database, coreOptions)
  const store: WorkLogStore = Object.freeze({
    ...base,
    detail: (workKey: string) => base.detail(workKey) as WorkLogDetail,
    ...(detailController === undefined ? {} : {
      setAnalysisBodyReader: detailController.setAnalysisBodyReader,
      setInterpretationBodyReader: detailController.setInterpretationBodyReader
    }),
    setDetailReaders: (next: WorkLogDetailReaders): void => {
      detailReaders = Object.freeze({ ...detailReaders, ...next })
    }
  })
  extension?.ensurePorts?.(store)
  return store
}

export type { WorkLogListItem, WorkLogPage } from '../read/workLogShapes'
