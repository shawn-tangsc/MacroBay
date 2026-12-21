import type { DatabaseSync } from 'node:sqlite'

import type { WorkLogDetail, WorkLogPage, WorkLogCompletenessReport } from '../read/workLogShapes'
import type { WorkLogActorStatus, WorkLogEventKind } from './workLog'
import type { WorkLogAnalysisBody } from './detailProjection'

/**
 * 工作记录存储工厂的能力内容扩展点（产品/能力装配注册，平台只认端口）。
 *
 * 存储机制、建表与读口都在平台；详情补充与能力内容由注册方按结构注入。
 */
export type WorkLogDetailReaders = Readonly<{
  newsJudgementOf?: (itemId: string) => unknown
  magnitudeOf?: (itemId: string) => unknown
  materialsOf?: (itemId: string) => unknown
  isDeepReviewTransferred?: (runId: string) => boolean
}>

export type WorkLogDetailResolvers = Readonly<{
  setAnalysisBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => WorkLogAnalysisBody | undefined) => void
  setInterpretationBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void
}>

export type WorkLogStorePort = Readonly<{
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
  statusSummary: (input?: { since?: string }) => readonly WorkLogActorStatus[]
  completeness: (input?: { cutoff?: string }) => WorkLogCompletenessReport
  detail: (workKey: string) => WorkLogDetail
}>

export type WorkLogStoreExtension = Readonly<{
  configureDetail?: (database: DatabaseSync) => WorkLogDetailResolvers
  decorateDetail?: (input: Readonly<{
    database: DatabaseSync
    detail: WorkLogDetail
    workKey: string
    readers: WorkLogDetailReaders
  }>) => WorkLogDetail
  ensurePorts?: (store: WorkLogStorePort) => void
}>

let extension: WorkLogStoreExtension | undefined

export function registerWorkLogStoreExtension(next: WorkLogStoreExtension): void {
  extension = Object.freeze({ ...next })
}

export function currentWorkLogStoreExtension(): WorkLogStoreExtension | undefined {
  return extension
}

export function resetWorkLogStoreExtensionForTests(): void {
  extension = undefined
}
