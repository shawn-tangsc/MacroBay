/**
 * 殿读口（**产品薄壳**）：读口的实现已搬进 `@platform/agent-hall/read/workLogReader`，
 * 这里只做三件产品侧的事：
 *  1. 把「谁在 12 格里」交给名册策略（`leadActorKeys`）；
 *  2. 把产品的三块详情内容注册成详情投影端口（市场状态行详情 / 分析正文 / 解读正文 / 场次延迟 / 保留天数）；
 *  3. 把平台详情里的 `rowDetail` 还原成产品渲染层认的 `marketStateDetail`（新闻分析那一块仍由 store 的包装补）。
 *
 * 行为与搬迁前逐项相同：读的仍是同一张表、同一批字段，只是耦合点从 import 变成了端口。
 *
 * 归属（B3-3，2026-12-20 定）：留产品装配面。判据：读口实现、游标/折叠/状态条与建表都在平台
 * `read/workLogReader`；这里只组装能力详情投影（market-watch 市场状态、event-watch 解读正文、
 * market-open 场次迟到）、产品分析失败归类与结论保留天数。这些能力投影和产品分析显示模型
 * 尚未下沉平台，且平台不能 import 能力/产品，装配只能留在这里。
 */
import { createWorkLogActorPolicy } from '@platform/agent-hall/contracts/actorRoster'
import { registerWorkLogDetailProjection } from '@platform/agent-hall/contracts/detailProjection'
import type { WorkLogDetailProjectionPort } from '@platform/agent-hall/contracts/detailProjection'
import {
  createWorkLogReader as createPlatformReader,
  type WorkLogDetail as PlatformWorkLogDetail,
  type WorkLogReader as PlatformWorkLogReader
} from '@platform/agent-hall/read/workLogReader'
import type { DatabaseSync } from 'node:sqlite'

import { analysisConclusionRetentionPolicy } from '../retention/analysisConclusionRetention'
import type { AnalysisBody } from '@platform/ai/analysis-run/store/bodyRead'
import type { AnalysisSessionSlot } from '@capabilities/shared-contracts'
import { sessionSlotCatchUpOf } from '@capabilities/market-open'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'
import { marketStateDetailOf } from '@capabilities/market-watch'
import { analysisFailureSentenceOf, analysisRunDisplayStatusOf } from '@platform/ai/analysis-run/run/runFailureDisplay'

export type {
  WorkLogCompletenessActor,
  WorkLogCompletenessMiss,
  WorkLogCompletenessReport,
  WorkLogListQueryInput,
  WorkLogMonitor,
  WorkLogMonitorState,
  WorkLogPage,
  WorkLogTokens
} from '@platform/agent-hall/read/workLogShapes'
export type { WorkLogListItem } from '@platform/agent-hall/read/workLogShapes'
export { workLogMonitorStates } from '@platform/agent-hall/read/workLogShapes'
import type {
  WorkLogCompletenessReport,
  WorkLogListItem,
  WorkLogListQueryInput,
  WorkLogPage
} from '@platform/agent-hall/read/workLogShapes'

/** 正文保留天数（产品策略一处定义；读口按它判「正文过期」）。 */
export const WORK_LOG_BODY_RETENTION_DAYS = Math.round(analysisConclusionRetentionPolicy.keepMs / 86_400_000)

/**
 * 详情：**平台形状 + 产品扩展**。产品这两块在第 2 笔里暂时仍是扩展字段，渲染层不改；
 * 平台侧统一走 `rowDetail`，本壳负责还原。
 */
export type WorkLogDetail = PlatformWorkLogDetail &
  Readonly<{
    marketStateDetail?: import('@capabilities/market-watch').MarketStateDetail
    newsAnalysisDetail?: import('@capabilities/intelligence').NewsAnalysisDetail
  }>

export type WorkLogReader = Readonly<{
  statusSummary: (input?: { since?: string }) => readonly import('@platform/agent-hall/contracts/workLog').WorkLogActorStatus[]
  completeness: (input?: { cutoff?: string }) => WorkLogCompletenessReport
  list: (input?: WorkLogListQueryInput) => WorkLogPage
  detail: (workKey: string) => WorkLogDetail
}>

/** 带跨库正文解析装配口的读口（装配根用它把日历库接进来）。 */
export type WorkLogReaderWithBodyResolver = WorkLogReader &
  Readonly<{
    setInterpretationBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void
    setAnalysisBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => AnalysisBody | undefined) => void
  }>

export function createWorkLogReader(
  database: DatabaseSync,
  options?: Readonly<{
    interpretationBody?: (detailRef: Readonly<Record<string, unknown>>) => string | undefined
    analysisBody?: (detailRef: Readonly<Record<string, unknown>>) => AnalysisBody | undefined
    isDeepReviewTransferred?: (runId: string) => boolean
    readerTimeZoneOf?: () => string
  }>
): WorkLogReaderWithBodyResolver {
  const policy = createWorkLogActorPolicy(capabilityRegistryAgentRoster)
  const mutable = {
    interpretationBody: options?.interpretationBody,
    analysisBody: options?.analysisBody
  }
  const port = (): WorkLogDetailProjectionPort =>
    Object.freeze({
      rowDetail: (row) => {
        const runId = row.detailRef.runId
        if (typeof runId !== 'string' || runId === '') return undefined
        const detail = marketStateDetailOf(database, runId)
        return detail === undefined ? undefined : Object.freeze({ marketStateDetail: detail })
      },
      ...(mutable.analysisBody === undefined ? {} : { analysisBody: mutable.analysisBody }),
      interpretationBody: (detailRef) => {
        if (mutable.interpretationBody !== undefined) return mutable.interpretationBody(detailRef)
        // 与搬迁前一致：没注入解析器时，解读正文在**同一个库**里就直读（跨库时由装配根注入解析器）。
        if (detailRef.table !== 'mi_macro_calendar_event_interpretation') return undefined
        const eventKey = detailRef.interpretationEventKey
        const dataKey = detailRef.dataKey
        if (typeof eventKey !== 'string' || typeof dataKey !== 'string') return undefined
        try {
          const row = database
            .prepare('select text from mi_macro_calendar_event_interpretation where event_key = ? and data_key = ? limit 1')
            .get(eventKey, dataKey) as { text: string | null } | undefined
          return typeof row?.text === 'string' && row.text.trim() !== '' ? row.text : undefined
        } catch {
          return undefined
        }
      },
      sessionSlotDelayed: (input) =>
        sessionSlotCatchUpOf(input.session as AnalysisSessionSlot, input.queuedAt, input.timeZone)?.slotDelayed,
      bodyRetentionDays: WORK_LOG_BODY_RETENTION_DAYS
    })
  // 装配期注册一次（纯内存写）：读口与其它消费者都从这里取同一份端口实现。
  registerWorkLogDetailProjection(port())
  const platform: PlatformWorkLogReader = createPlatformReader(database, {
    leadActorKeys: policy.leadActorKeys,
    detailProjection: port,
    ...(options?.isDeepReviewTransferred === undefined
      ? {}
      : { isDeepReviewTransferred: options.isDeepReviewTransferred }),
    ...(options?.readerTimeZoneOf === undefined ? {} : { readerTimeZoneOf: options.readerTimeZoneOf })
  })

  /**
   * 历史行读侧归类（2026-12-20）：库里的旧 `failed` 行不改写，读出来按 `failure_code` 归类——
   * 过时效读成 `stopped`（已中止，原因写清事件已过时效）、合法低分读成 `skipped`（已跳过）；
   * 并把 `failure_code + failure_detail_code` 翻成一句人话补进 `payload.detail`，殿行不再落
   * 「未记录原因」。只碰带 `detailRef.runId` 的分析运行行。
   */
  const normalizeRunItem = (item: WorkLogListItem): WorkLogListItem => {
    const runId = item.detailRef.runId
    if (typeof runId !== 'string' || runId === '') return item
    const failureCode = typeof item.detailRef.failureCode === 'string' ? item.detailRef.failureCode : null
    const failureDetailCode = typeof item.detailRef.failureDetailCode === 'string' ? item.detailRef.failureDetailCode : null
    let status: WorkLogListItem['status'] = item.status
    if (item.status === 'failed') {
      const display = analysisRunDisplayStatusOf({ status: 'failed', failureCode, failureDetailCode })
      if (display === 'stale') status = 'stopped'
      else if (display === 'skipped') status = 'skipped'
    }
    const existing = typeof item.payload?.detail === 'string' ? item.payload.detail.trim() : ''
    const sentence = existing !== '' || (status !== 'failed' && status !== 'skipped' && status !== 'stopped')
      ? undefined
      : analysisFailureSentenceOf(failureCode, failureDetailCode)
    if (status === item.status && sentence === undefined) return item
    return Object.freeze({
      ...item,
      status,
      ...(sentence === undefined ? {} : { payload: Object.freeze({ ...(item.payload ?? {}), detail: sentence }) })
    })
  }
  const normalizePage = (page: WorkLogPage): WorkLogPage => Object.freeze({
    ...page,
    items: page.items.map(normalizeRunItem),
    ...(page.hiddenFixedRoleItems === undefined ? {} : { hiddenFixedRoleItems: page.hiddenFixedRoleItems.map(normalizeRunItem) })
  })
  const normalizeDetail = (detail: WorkLogDetail): WorkLogDetail => Object.freeze({
    ...detail,
    items: detail.items.map(normalizeRunItem)
  })

  return Object.freeze({
    statusSummary: platform.statusSummary,
    completeness: platform.completeness,
    list: (input?: WorkLogListQueryInput): WorkLogPage => {
      const page = normalizePage(platform.list(input))
      // 读侧归一出来的 `skipped` 与库内 `skipped` 同口径（2026-12-20）：默认列表（非 includeUnproductive）
      // 一律挡掉——旧的 failed + 合法低分/过时效行读出来是 skipped，不能它们进殿而新 skipped 不进。
      if (input?.includeUnproductive === true) return page
      const keep = (item: WorkLogListItem): boolean => item.status !== 'skipped'
      const items = page.items.filter(keep)
      const hidden = page.hiddenFixedRoleItems?.filter(keep)
      if (items.length === page.items.length && (hidden === undefined || hidden.length === page.hiddenFixedRoleItems!.length)) return page
      return Object.freeze({
        ...page,
        items,
        ...(hidden === undefined ? {} : { hiddenFixedRoleItems: hidden })
      })
    },
    detail: (workKey: string): WorkLogDetail => {
      const base = normalizeDetail(platform.detail(workKey))
      const rowDetail = (base as { rowDetail?: { marketStateDetail?: WorkLogDetail['marketStateDetail'] } }).rowDetail
      const marketStateDetail = rowDetail?.marketStateDetail
      if (marketStateDetail === undefined) return base
      return Object.freeze({ ...base, marketStateDetail })
    },
    setInterpretationBodyReader: (resolver) => {
      mutable.interpretationBody = resolver
    },
    setAnalysisBodyReader: (resolver) => {
      mutable.analysisBody = resolver
    }
  })
}

export type { WorkLogListItem as WorkLogRow }
