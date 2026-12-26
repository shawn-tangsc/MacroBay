/**
 * 产品装配期的殿端口接线（B1）：产品只做能力内容与文案的绑定，
 * 通用注册机制（读口/名册/文案/结论端口、详情投影与扩展点）在 `@platform/agent-hall`。
 *
 * 本文件是产品主进程入口（由生成的 `productRuntimeEntries.ts` 以 side-effect 加载），
 * 不再留在 `catalogs/` 纯声明目录里。
 */
import type { DatabaseSync } from 'node:sqlite'

import { installAgentHallAssembly, type AgentHallAssemblyInput, type WorkLogDetail, type WorkLogDetailReaders } from '@platform/agent-hall'
import { analysisFailureSentenceOf } from '@platform/ai/analysis-run/run/runFailureDisplay'
import { analysisConclusionRetentionPolicy } from '@platform/ai/analysis-run/retention/analysisConclusionRetention'
import { registerMarketAnalysisRepositoryExtension } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { registerProductIdentityAlias } from '@platform/product-identity/productIdentityAliases'

import { createHallRecordVerdictPort, currentPostRunSourceReader } from '@capabilities/we-media'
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
  marketStateDetailOf,
  marketStateRefusalWorkLogContent,
  marketStateRuleWorkLogContent,
  marketStateWorkLogContentOfRun,
  workLogObjectOf,
  workLogSummaryOf
} from '@capabilities/market-watch'
import { triggerRuleNames } from '@capabilities/market-watch/browser'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'
import {
  analysisRoleForTrigger,
  analysisRunLineOf,
  briefingWriteDecision,
  buildBriefingWorkRecord
} from '@capabilities/briefing'
import { eventWatchWorkLogWritePoints } from '@capabilities/event-watch'
import { dragonWorkLogContentOfRun } from '@capabilities/macro-research'
import { sessionOpenWorkLogRunContentProvider, sessionSlotCatchUpOf } from '@capabilities/market-open'
import { SignalLedgerError, signalLedgerErrorCodes, type AnalysisSessionSlot } from '@capabilities/shared-contracts'
import { ANALYSIS_MODULE_ID_MISMATCH_ERROR, signalModuleIdOfTriggerKey } from '@capabilities/briefing/browser'

import { agentRoles } from '../../catalogs/agentRoleRows'
import { analysisModelVocabulary } from '../../catalogs/analysisModelVocabulary'
import { resolveProductOrSentimentTextKey, resolveProductTextKey } from '../shared/i18n/productTextTable'
import { analysisRunAuthorOfFacts } from './agentHallRunAuthor'

/**
 * 产品身份改名：本模块由 `productRuntimeEntries.ts` 在主进程 bootstrap 前以 side-effect 加载，
 * 必须在 `bootstrapDesktopApp` 读 `legacyProductIdsOf` 之前登记，数据目录、平台库与作业库迁移才拿得到旧 id。
 */
registerProductIdentityAlias('market-intelligence', 'crypto')

/** 正文保留天数（产品策略一处定义；读口按它判「正文过期」）。 */
export const WORK_LOG_BODY_RETENTION_DAYS = Math.round(analysisConclusionRetentionPolicy.keepMs / 86_400_000)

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

const detail: AgentHallAssemblyInput['detail'] = {
  rowDetailOf: (database, row) => {
    const runId = row.detailRef.runId
    if (typeof runId !== 'string' || runId === '') return undefined
    const marketStateDetail = marketStateDetailOf(database, runId)
    return marketStateDetail === undefined ? undefined : { marketStateDetail }
  },
  interpretationBodyOf: (database, detailRef) => {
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
}

const runContentProviders: AgentHallAssemblyInput['runContentProviders'] = [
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
]

const actorOfRoleKey = (zodiacKey: string | undefined): string | undefined => {
  if (zodiacKey === undefined) return undefined
  const role = agentRoles.find((candidate) => candidate.zodiacKey === zodiacKey)
  if (role === undefined) return undefined
  return role.agentId.startsWith('zodiac-') ? role.agentId : undefined
}

installAgentHallAssembly({
  detail,
  decorateDetail: ({ database, detail: workLogDetail, readers }) =>
    decorateProductWorkLogDetail({ database, detail: workLogDetail, readers }),
  runContentProviders,
  writePointExtension: {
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
  },
  copyResolver: resolveProductOrSentimentTextKey,
  verdictPortOf: (store) => createHallRecordVerdictPort({
    readPostSource: () => currentPostRunSourceReader(),
    latestItemOf: (workKey) => {
      try {
        const latest = store.detail(workKey).items.at(-1)
        return latest === undefined ? undefined : { status: latest.status, ...(latest.payload === undefined ? {} : { payload: latest.payload }) }
      } catch {
        return undefined
      }
    }
  }),
  actorResolver: {
    actorOfRoleKey,
    actorForTrigger: (triggerKey, moduleId) => actorOfRoleKey(analysisRoleForTrigger(triggerKey, moduleId)?.zodiacKey),
    actorForAnalysisRun: (facts) => analysisRunAuthorOfFacts(facts)
  },
  agentTurnRoles: agentRoles.map((role) => ({ agentId: role.agentId, roleKey: role.zodiacKey })),
  streamTextResolvers: {
    productOrSentiment: resolveProductOrSentimentTextKey,
    product: resolveProductTextKey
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
