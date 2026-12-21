import type { DatabaseSync } from 'node:sqlite'

import {
  createWorkLogStoreCore,
  type WorkLogStoreCore,
  type WorkLogStoreCoreOptions
} from '@platform/agent-hall/store/workLogStoreCore'
import type { AgentHallAppendedPayload as WorkLogAppendedPayload } from '@platform/agent-hall/runtime/events'
import type {
  WorkLogCompletenessReport, WorkLogDetail as PlatformWorkLogDetail, WorkLogListItem, WorkLogPage
} from '@platform/agent-hall/read/workLogShapes'
import type { WorkLogActorStatus, WorkLogAppendedEntry, WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'
import type { ZodiacActorKey } from '../catalogs/zodiacActorKeys'
import { configureProductWorkLogDetailProjection, ensureProductAgentHallPorts } from '../service/intelligence/agent-hall/registerProductAgentHallPorts'
import { newsAnalysisDetailOf } from '@capabilities/intelligence'
import { productSourceCatalogReader } from '../service/intelligence/application/sourceRegistryPorts'
import { analysisModelVocabulary } from '../service/intelligence/analysis-runtime/analysisModelVocabulary'
import { triggerRuleNames } from '@capabilities/market-watch/browser'

/**
 * 殿工作日志的产品薄装配（B3-3）：机制全在平台 `agent-hall`（建表/唯一写者/版本追加/事务/
 * 流水队列/叫醒发射器/活动内存/读口）；这里只做三件产品侧的事：
 *  1. 注入产品文案解析器（流水行）与角色名册策略（`registerProductAgentHallPorts`）；
 *  2. 组装能力详情投影端口（市场状态、新闻分析、场次延迟、正文保留天数）；
 *  3. 申猴新闻分析那九块的产品详情扩展（`newsAnalysisDetailOf`）。
 * 平台不 import 能力/产品，故这层装配留产品。
 */

export { createWorkLogSchema } from '@platform/agent-hall/store/workLogSchema'
export { WORK_LOG_BODY_RETENTION_DAYS } from '../service/intelligence/agent-hall/registerProductAgentHallPorts'

export type WorkLogStoreOptions = Readonly<{
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
  isDeepReviewTransferred?: (runId: string) => boolean
  readerTimeZoneOf?: () => string
  emitAppended?: (payload: WorkLogAppendedPayload) => void
}>

export type WorkLogDetailReaders = Readonly<{
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
  magnitudeOf?: (itemId: string) => import('@capabilities/intelligence').NewsMagnitude | undefined
  materialsOf?: (itemId: string) => import('@capabilities/intelligence').NewsMaterials | undefined
  isDeepReviewTransferred?: (runId: string) => boolean
}>

/** 详情：平台形状 + 产品扩展（渲染层认的这两块）。 */
export type WorkLogDetail = PlatformWorkLogDetail &
  Readonly<{
    marketStateDetail?: import('@capabilities/market-watch').MarketStateDetail
    newsAnalysisDetail?: import('@capabilities/intelligence').NewsAnalysisDetail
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
      actorKeys?: readonly ZodiacActorKey[]
      eventKinds?: readonly import('@platform/agent-hall/contracts/workLog').WorkLogEventKind[]
      reportableOnly?: boolean
      homeSentinels?: boolean
      includeUnproductive?: boolean
    }>) => WorkLogPage
    detail: (workKey: string) => WorkLogDetail
  }>

export function createWorkLogStore(database: DatabaseSync, options: WorkLogStoreOptions = {}): WorkLogStore {
  const detailController = configureProductWorkLogDetailProjection(database)
  let detailReaders: WorkLogDetailReaders = Object.freeze({
    ...(options.newsJudgementOf === undefined ? {} : { newsJudgementOf: options.newsJudgementOf }),
    ...(options.isDeepReviewTransferred === undefined ? {} : { isDeepReviewTransferred: options.isDeepReviewTransferred })
  })

  function detailWithNewsAnalysis(platformBase: PlatformWorkLogDetail, workKey: string): WorkLogDetail {
    const rowDetail = (platformBase as { rowDetail?: { marketStateDetail?: WorkLogDetail['marketStateDetail'] } }).rowDetail
    const marketStateDetail = rowDetail?.marketStateDetail
    const baseDetail: WorkLogDetail = marketStateDetail === undefined
      ? platformBase
      : Object.freeze({ ...platformBase, marketStateDetail })
    const latest = baseDetail.items.at(-1)
    const judgementOf = detailReaders.newsJudgementOf
    if (baseDetail.bodyState !== 'ok' || latest === undefined || judgementOf === undefined) return baseDetail
    const runId = latest.detailRef.runId
    if (typeof runId !== 'string' || runId === '') return baseDetail
    let newsAnalysisDetail: import('@capabilities/intelligence').NewsAnalysisDetail | undefined
    try {
      const magnitudeOf = detailReaders.magnitudeOf
      newsAnalysisDetail = newsAnalysisDetailOf(database, runId, {
        catalog: productSourceCatalogReader,
        vocabulary: analysisModelVocabulary,
        triggerRuleNames,
        ...(latest.tokens === undefined ? {} : { tokens: latest.tokens }),
        judgementOf,
        ...(magnitudeOf === undefined ? {} : { magnitudeOf }),
        ...(detailReaders.materialsOf === undefined ? {} : { materialsOf: detailReaders.materialsOf })
      })
    } catch {
      newsAnalysisDetail = undefined
    }
    return newsAnalysisDetail === undefined ? baseDetail : Object.freeze({ ...baseDetail, newsAnalysisDetail })
  }

  const coreOptions: WorkLogStoreCoreOptions = {
    ...(options.emitAppended === undefined ? {} : { emitAppended: options.emitAppended }),
    isDeepReviewTransferred: (runId) => detailReaders.isDeepReviewTransferred?.(runId) === true,
    ...(options.readerTimeZoneOf === undefined ? {} : { readerTimeZoneOf: options.readerTimeZoneOf }),
    decorateDetail: (platformBase, workKey) => detailWithNewsAnalysis(platformBase, workKey)
  }
  const base: WorkLogStoreCore = createWorkLogStoreCore(database, coreOptions)

  const store: WorkLogStore = Object.freeze({
    ...base,
    detail: (workKey: string) => base.detail(workKey) as WorkLogDetail,
    setAnalysisBodyReader: detailController.setAnalysisBodyReader,
    setInterpretationBodyReader: detailController.setInterpretationBodyReader,
    setDetailReaders: (next: WorkLogDetailReaders): void => {
      detailReaders = Object.freeze({ ...detailReaders, ...next })
    }
  })
  ensureProductAgentHallPorts(store)
  return store
}

export type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
