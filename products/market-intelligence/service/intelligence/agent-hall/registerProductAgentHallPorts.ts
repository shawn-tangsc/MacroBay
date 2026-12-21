/**
 * 产品装配期的殿端口注册（B1）：名册只注册一次（平台从同一份派生写权限与显示名单）；
 * 读口只在平台还没人注册时登记一次（平台 IPC handler 只转发）。
 */
import { currentAgentHallReadPorts, registerAgentHallReadPorts } from '@platform/agent-hall/contracts/readPorts'
import { currentAgentRoster, registerAgentRoster } from '@platform/agent-hall/contracts/rosterRegistry'
import { currentHallRecordVerdictPort, registerHallRecordVerdictPort } from '@platform/agent-hall/contracts/verdict'
import { currentAgentHallCopyPort, registerAgentHallCopyPort } from '@platform/agent-hall/contracts/copy'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'
import { registerCapabilitySurfacesPort } from '@platform/agent-hall/contracts/capabilitySurfaces'
import { currentHallSurfacesPort } from '@platform/agent-hall/contracts/surfaces'

import { createHallRecordVerdictPort, currentPostRunSourceReader } from '@capabilities/we-media'
import { currentWorkLogActivity } from '@platform/agent-hall/read/workLogActivity'
import { registerWorkLogRunContentProviders } from '@platform/agent-hall/contracts/workLogRunContent'
import { registerWorkLogActorResolver } from '@platform/agent-hall/contracts/workLogActorResolution'
import { agentRoles } from '../../../catalogs/agentRoleCatalog'
import { analysisRoleForTrigger } from '../../../catalogs/agentRoleCatalog'
import { analysisFailureSentenceOf } from '@platform/ai/analysis-run/run/runFailureDisplay'
import { dragonWorkLogContentOfRun } from '@capabilities/macro-research'
import { capitalWorkLogRunContentProvider } from '@capabilities/funds-ledger'
import { analysisWorkLogContentOfRun } from '@capabilities/derivatives'
import { fearGreedWorkLogContentOfRun } from '@capabilities/sentiment'
import {
  moduleSignalEvidenceAdapter,
  mostSevereSkippedEvidence,
  newsAnalysisDetailOf,
  newsWorkLogRunContentProvider,
  parseSignalEvidence,
  signalEvidenceJson
} from '@capabilities/intelligence'
import {
  marketStateRefusalWorkLogContent,
  marketStateRuleWorkLogContent,
  marketStateWorkLogContentOfRun,
  workLogObjectOf,
  workLogSummaryOf
} from '@capabilities/market-watch'
import { triggerRuleNames } from '@capabilities/market-watch/browser'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'
import { briefingWriteDecision, buildBriefingWorkRecord } from '@capabilities/briefing'
import { eventWatchWorkLogWritePoints } from '@capabilities/event-watch'
import { SignalLedgerError, signalLedgerErrorCodes } from '@capabilities/shared-contracts'
import { ANALYSIS_MODULE_ID_MISMATCH_ERROR, signalModuleIdOfTriggerKey } from '@capabilities/briefing/browser'
import { sessionOpenWorkLogRunContentProvider } from '@capabilities/market-open'
import type { DatabaseSync } from 'node:sqlite'
import { registerWorkLogDetailProjection } from '@platform/agent-hall/contracts/detailProjection'
import { analysisConclusionRetentionPolicy } from '@platform/ai/analysis-run/retention/analysisConclusionRetention'
import { marketStateDetailOf } from '@capabilities/market-watch'
import { sessionSlotCatchUpOf } from '@capabilities/market-open'
import type { AnalysisSessionSlot } from '@capabilities/shared-contracts'
import {
  registerWorkLogStoreExtension,
  registerWorkLogWritePointExtension,
  type WorkLogDetail,
  type WorkLogDetailReaders,
  type WorkLogStore
} from '@platform/agent-hall'
import { registerMarketAnalysisRepositoryExtension } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { analysisModelVocabulary } from '../../../analysis-runtime/analysisModelVocabulary'
import { analysisRunLineOf } from '../../../analysis-runtime/analysisTriggerSourcePolicy'
import { resolveProductOrSentimentTextKey, resolveProductTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { registerAgentTurnForRoles } from '@platform/agent-hall/ai/agentTurnRegistration'

// 流水行文案的产品解析器在装配期注入（平台读口只认端口）。
configureHallStreamTextResolvers({ productOrSentiment: resolveProductOrSentimentTextKey, product: resolveProductTextKey })

/** 正文保留天数（产品策略一处定义；读口按它判「正文过期」）。 */
export const WORK_LOG_BODY_RETENTION_DAYS = Math.round(analysisConclusionRetentionPolicy.keepMs / 86_400_000)

/** 详情投影的能力装配：只在产品装配层 import 能力详情，平台只认注册端口。 */
export function configureProductWorkLogDetailProjection(database: DatabaseSync): Readonly<{
  setAnalysisBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => Readonly<{ paragraphs: readonly string[]; triggerReason?: string }> | undefined) => void
  setInterpretationBodyReader: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void
}> {
  let interpretationBodyResolver: ((detailRef: Readonly<Record<string, unknown>>) => string | undefined) | undefined
  let analysisBodyResolver: ((detailRef: Readonly<Record<string, unknown>>) => Readonly<{ paragraphs: readonly string[]; triggerReason?: string }> | undefined) | undefined
  const publish = (): void => {
    registerWorkLogDetailProjection(Object.freeze({
      rowDetail: (row) => {
        const runId = row.detailRef.runId
        if (typeof runId !== 'string' || runId === '') return undefined
        const detail = marketStateDetailOf(database, runId)
        return detail === undefined ? undefined : Object.freeze({ marketStateDetail: detail })
      },
      ...(analysisBodyResolver === undefined ? {} : { analysisBody: analysisBodyResolver }),
      interpretationBody: (detailRef) => {
        if (interpretationBodyResolver !== undefined) return interpretationBodyResolver(detailRef)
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
    }))
  }
  publish()
  return Object.freeze({
    setAnalysisBodyReader: (resolver) => {
      analysisBodyResolver = resolver
      publish()
    },
    setInterpretationBodyReader: (resolver) => {
      interpretationBodyResolver = resolver
      publish()
    }
  })
}

function registerProductWorkLogRunContent(): void {
  registerWorkLogRunContentProviders([
    (input) => dragonWorkLogContentOfRun(input.database, input.runId),
    capitalWorkLogRunContentProvider,
    (input) => analysisWorkLogContentOfRun(input.database, input.runId),
    (input) => {
      const content = marketStateWorkLogContentOfRun(input.database, input.runId)
      if (content.kind !== 'content') return undefined
      return {
        ...(Object.keys(content.titleParams).length === 0 ? {} : { titleParams: content.titleParams }),
        ...(Object.keys(content.payload).length === 0 ? {} : { payload: content.payload })
      }
    },
    sessionOpenWorkLogRunContentProvider,
    (input) => fearGreedWorkLogContentOfRun(input.database, input.runId),
    newsWorkLogRunContentProvider,
    (input) => {
      if (input.status !== 'failed' && input.status !== 'abandoned' && input.status !== 'skipped') return undefined
      const row = input.database
        .prepare('select failure_code, failure_detail_code from mi_analysis_runs where id=?')
        .get(input.runId) as { failure_code?: unknown; failure_detail_code?: unknown } | undefined
      const sentence = analysisFailureSentenceOf(
        typeof row?.failure_code === 'string' ? row.failure_code : undefined,
        typeof row?.failure_detail_code === 'string' ? row.failure_detail_code : undefined
      )
      return sentence === undefined ? undefined : { payload: { detail: sentence } }
    }
  ])
}

/** 触发键 → 生肖 → actorId 的产品映射：平台只认端口，不 import 角色表或分析契约。 */
export function registerProductWorkLogActorResolver(): void {
  const actorOfRoleKey = (zodiacKey: string | undefined): string | undefined => {
    if (zodiacKey === undefined) return undefined
    const role = agentRoles.find((candidate) => candidate.zodiacKey === zodiacKey)
    if (role === undefined) return undefined
    return role.agentId.startsWith('zodiac-') ? role.agentId : undefined
  }
  registerWorkLogActorResolver({
    actorOfRoleKey,
    actorForTrigger: (triggerKey, moduleId) => actorOfRoleKey(analysisRoleForTrigger(triggerKey, moduleId)?.zodiacKey)
  })
}

registerProductWorkLogActorResolver()
registerAgentTurnForRoles(agentRoles)

function decorateProductWorkLogDetail(input: Readonly<{
  database: DatabaseSync
  detail: WorkLogDetail
  readers: WorkLogDetailReaders
}>): WorkLogDetail {
  const rowDetail = (input.detail as { rowDetail?: { marketStateDetail?: unknown } }).rowDetail
  const marketStateDetail = rowDetail?.marketStateDetail
  const baseDetail: WorkLogDetail = marketStateDetail === undefined
    ? input.detail
    : Object.freeze({ ...input.detail, marketStateDetail }) as WorkLogDetail
  const latest = baseDetail.items.at(-1)
  const judgementOf = input.readers.newsJudgementOf
  if (baseDetail.bodyState !== 'ok' || latest === undefined || judgementOf === undefined) return baseDetail
  const runId = latest.detailRef.runId
  if (typeof runId !== 'string' || runId === '') return baseDetail
  let newsAnalysisDetail: unknown
  try {
    const magnitudeOf = input.readers.magnitudeOf
    newsAnalysisDetail = newsAnalysisDetailOf(input.database, runId, {
      catalog: productSourceCatalogReader,
      vocabulary: analysisModelVocabulary,
      triggerRuleNames,
      ...(latest.tokens === undefined ? {} : { tokens: latest.tokens }),
      judgementOf: judgementOf as Parameters<typeof newsAnalysisDetailOf>[2]['judgementOf'],
      ...(magnitudeOf === undefined ? {} : { magnitudeOf: magnitudeOf as Parameters<typeof newsAnalysisDetailOf>[2]['magnitudeOf'] }),
      ...(input.readers.materialsOf === undefined ? {} : { materialsOf: input.readers.materialsOf as Parameters<typeof newsAnalysisDetailOf>[2]['materialsOf'] })
    })
  } catch {
    newsAnalysisDetail = undefined
  }
  return newsAnalysisDetail === undefined
    ? baseDetail
    : Object.freeze({ ...baseDetail, newsAnalysisDetail }) as WorkLogDetail
}

export function ensureProductAgentHallPorts(
  store: Pick<WorkLogStore, 'list' | 'detail' | 'statusSummary' | 'completeness'>
): void {
  registerProductWorkLogRunContent()
  // C7-1：能力注册表的 surfaces 声明装配成殿的入口端口（缺 component/title 的由适配器跳过）。
  if (currentHallSurfacesPort() === undefined) registerCapabilitySurfacesPort()
  // 显示与写校验共用能力注册表构建的同一份名册；产品旧表已由 C8 删除。
  if (currentAgentRoster() === undefined) registerAgentRoster(capabilityRegistryAgentRoster)
  if (currentAgentHallCopyPort() === undefined) {
    registerAgentHallCopyPort({
      resolve: (language, key, params) => {
        const text = resolveProductOrSentimentTextKey(language, key, params)
        return text === '' || text === key ? null : text
      }
    })
  }
  if (currentHallRecordVerdictPort() === undefined) {
    registerHallRecordVerdictPort(
      createHallRecordVerdictPort({
        readPostSource: () => currentPostRunSourceReader(),
        latestItemOf: (workKey) => {
          try {
            const latest = store.detail(workKey).items.at(-1)
            return latest === undefined ? undefined : { status: latest.status, ...(latest.payload === undefined ? {} : { payload: latest.payload }) }
          } catch {
            return undefined
          }
        }
      })
    )
  }
  if (currentAgentHallReadPorts() !== undefined) return
  registerAgentHallReadPorts({
    // 产品的存储口还带着旧窄类型（ZodiacActorKey）；平台读口收的是名册开放的 string[]，形状相同。
    list: (input) => store.list(input as never),
    detail: (workKey) => store.detail(workKey),
    statusSummary: (input) => store.statusSummary(input),
    completeness: (input) => store.completeness(input),
    activity: () => currentWorkLogActivity()?.snapshot()
  })
}

registerWorkLogStoreExtension({
  configureDetail: configureProductWorkLogDetailProjection,
  decorateDetail: ({ database, detail, readers }) => decorateProductWorkLogDetail({ database, detail, readers }),
  ensurePorts: ensureProductAgentHallPorts
})

registerWorkLogWritePointExtension({
  objectOf: workLogObjectOf,
  summaryOf: workLogSummaryOf,
  ruleContentOf: ({ database, ledgerId, triggerRuleId }) => marketStateRuleWorkLogContent(database, ledgerId, triggerRuleId),
  refusalContentOf: (input) => marketStateRefusalWorkLogContent(input),
  briefing: {
    buildRecord: buildBriefingWorkRecord,
    writeDecision: (latest) => briefingWriteDecision(latest)
  },
  eventWatch: {
    broadcastSaved: eventWatchWorkLogWritePoints.broadcastSaved,
    backfillBusinessRows: eventWatchWorkLogWritePoints.backfillBusinessRows,
    webBackfillRecorded: eventWatchWorkLogWritePoints.webBackfillRecorded,
    interpretationRecorded: eventWatchWorkLogWritePoints.interpretationRecorded
  }
})

registerMarketAnalysisRepositoryExtension({
  signalEvidence: {
    adapter: moduleSignalEvidenceAdapter,
    parse: parseSignalEvidence,
    json: signalEvidenceJson,
    mostSevereSkipped: (queued: unknown) => mostSevereSkippedEvidence(queued as Parameters<typeof mostSevereSkippedEvidence>[0])
  },
  rewriteRefusedError: () => new SignalLedgerError(signalLedgerErrorCodes.rewriteRefused),
  triggerPolicy: {
    moduleIdOfTriggerKey: signalModuleIdOfTriggerKey,
    mismatchError: ANALYSIS_MODULE_ID_MISMATCH_ERROR,
    analysisRunLineOf
  }
})
