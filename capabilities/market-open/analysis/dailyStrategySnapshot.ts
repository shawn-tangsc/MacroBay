import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  type AnalysisDomain
} from '@capabilities/shared-contracts'
import { buildMarketAnalysisContext } from '@capabilities/briefing'

import { marketOpenRuntimePorts } from './sessionOpenSnapshot'

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'
const READ_PORT_MISSING_ERROR = 'analysis-read-port-missing'
const MARKET_OPEN_POLICY_VERSION = 'cryptoMarketAnalysisTriggerPolicy.v1'

type AnyReadPort = Readonly<Record<string, unknown>>

function portOf<T>(runtime: NonNullable<ReturnType<typeof marketOpenRuntimePorts>>, capabilityId: string): T {
  const port = runtime.readPorts.get<T>(capabilityId)
  if (port === undefined) throw new Error(`${READ_PORT_MISSING_ERROR}:${capabilityId}`)
  return port
}

const fn = <T>(value: unknown): T | undefined => (typeof value === 'function' ? value as T : undefined)

/**
 * 08:00 新档快照：复用产品六域上下文构建（跨资产 / 利率+美元黄金+政策路径 / 资金面含稳定币 / 情绪 / 持仓 / 日历），
 * 再把结果装订成冻结快照。只经已声明 dependsOn 的读口取数；缺读口 fail-closed。
 * 关键位/σ/上一版判断由数据原主与 Agent 框架的读口就位后按同一读口补入（见实现计划 §5）。
 */
export async function buildDailyStrategySnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = marketOpenRuntimePorts()
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const asOf = input.now
  const eventGroupId = input.run.eventGroupId
  const marketWatch = portOf<AnyReadPort>(runtime, 'market-watch')
  const derivatives = portOf<AnyReadPort>(runtime, 'derivatives')
  const fundsLedger = portOf<AnyReadPort>(runtime, 'funds-ledger')
  const sentiment = portOf<AnyReadPort>(runtime, 'sentiment')
  const eventWatch = portOf<AnyReadPort>(runtime, 'event-watch')
  const macroResearch = portOf<AnyReadPort>(runtime, 'macro-research')
  const funding = (derivatives.funding ?? {}) as AnyReadPort

  const queryService = {
    queryMarketCalendarMonth: fn(eventWatch.queryMarketCalendarMonth),
    queryMacroMarketSnapshot: fn(macroResearch.queryMacroMarketSnapshot),
    queryMacroRatesSnapshot: fn(macroResearch.queryMacroRatesSnapshot),
    queryPolicyPath: fn(macroResearch.queryPolicyPath),
    queryMarketDivergence: fn(marketWatch.queryMarketDivergence),
    queryCapitalConditionsSnapshot: fn(fundsLedger.queryCapitalConditionsSnapshot),
    queryFearGreedSnapshot: fn(sentiment.queryFearGreedSnapshot),
    querySentimentOptionsCard: fn(sentiment.querySentimentOptionsCard),
    queryFundingRateHistory: fn(funding.queryFundingRateHistory),
    queryOpenInterestHistory: fn(funding.queryOpenInterestHistory),
    queryCrossAssetSnapshot: fn(marketWatch.queryCrossAssetSnapshot),
    getSourceHealth: undefined,
    getCrossAssetQueryFailure: fn(marketWatch.getCrossAssetQueryFailure)
  }

  const context = await buildMarketAnalysisContext(
    { eventGroupId, asOf },
    queryService as never
  )
  if (context.state !== 'available') throw new Error(context.errorCode)

  const preparedContext = {
    profileId: MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId,
    asOf: context.asOf,
    dataCutoff: context.dataCutoff,
    facts: [...context.facts].sort((left, right) =>
      left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId)),
    missingDomains: [...context.missingDomains],
    caveats: [...context.caveats].sort(),
    evidenceRefs: [...context.evidenceRefs].sort((left, right) => left.evidenceRefId.localeCompare(right.evidenceRefId))
  }
  const prepared = await prepareSnapshot({
    listSnapshots: () => [],
    readItems: () => [],
    buildContext: async () => preparedContext,
    enrichEventEvidence: async value => value,
    enrichNewsSentiment: async value => value,
    enrichTriggeredNews: async value => ({ context: value })
  }, { eventGroupId, asOf })
  if ('state' in prepared) throw new Error(prepared.errorCode)

  const runSnapshotId = input.run.snapshotId.trim()
  const policyVersion = input.run.policyVersion.trim() === '' ? MARKET_OPEN_POLICY_VERSION : input.run.policyVersion
  return Object.freeze({
    id: runSnapshotId === '' ? `mi-es-${globalThis.crypto.randomUUID()}` : runSnapshotId,
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    eventGroupId,
    asOf: prepared.context.asOf,
    dataCutoff: prepared.context.dataCutoff,
    snapshotHash: prepared.snapshotHash,
    profileId: prepared.context.profileId,
    facts: prepared.context.facts as readonly AgentFact<AnalysisDomain>[],
    missingDomains: prepared.context.missingDomains,
    caveats: prepared.context.caveats,
    evidenceRefs: prepared.context.evidenceRefs as readonly AgentEvidenceRef[],
    sourceHealth: [],
    createdAt: runtime.now(),
    policyVersion
  })
}
