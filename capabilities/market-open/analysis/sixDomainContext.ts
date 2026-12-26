import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { MARKET_ANALYSIS_CONTRACT_POLICY, type AnalysisDomain } from '@capabilities/shared-contracts'
import { buildMarketAnalysisContext } from '@capabilities/briefing'

import type { MarketOpenRuntimePorts } from './sessionOpenSnapshot'

type AnyReadPort = Readonly<Record<string, unknown>>

const READ_PORT_MISSING_ERROR = 'analysis-read-port-missing'

function portOf<T>(runtime: MarketOpenRuntimePorts, capabilityId: string): T {
  const port = runtime.readPorts.get<T>(capabilityId)
  if (port === undefined) throw new Error(`${READ_PORT_MISSING_ERROR}:${capabilityId}`)
  return port
}

export const fnOf = <T>(value: unknown): T | undefined => (typeof value === 'function' ? value as T : undefined)

export type SixDomainContext = Readonly<{
  asOf: string
  dataCutoff: string
  facts: AgentFact<AnalysisDomain>[]
  caveats: Set<string>
  evidenceRefs: AgentEvidenceRef[]
  missingDomains: readonly AnalysisDomain[]
}>

/**
 * 六域冻结上下文（跨资产 / 利率+美元黄金+政策路径 / 资金面含稳定币 / 情绪 / 持仓 / 日历）：
 * 复用产品 `buildMarketAnalysisContext` 的投影与四态缺口；只经已声明 dependsOn 的读口取数。
 * 新档与盘中复判共用这一份读取器，不复制第二套白名单。
 */
export async function buildSixDomainContext(
  runtime: MarketOpenRuntimePorts,
  input: Readonly<{ eventGroupId: string; asOf: string }>
): Promise<SixDomainContext> {
  const marketWatch = portOf<AnyReadPort>(runtime, 'market-watch')
  const derivatives = portOf<AnyReadPort>(runtime, 'derivatives')
  const fundsLedger = portOf<AnyReadPort>(runtime, 'funds-ledger')
  const sentiment = portOf<AnyReadPort>(runtime, 'sentiment')
  const eventWatch = portOf<AnyReadPort>(runtime, 'event-watch')
  const macroResearch = portOf<AnyReadPort>(runtime, 'macro-research')
  const funding = (derivatives.funding ?? {}) as AnyReadPort

  const queryService = {
    queryMarketCalendarMonth: fnOf(eventWatch.queryMarketCalendarMonth),
    queryMacroMarketSnapshot: fnOf(macroResearch.queryMacroMarketSnapshot),
    queryMacroRatesSnapshot: fnOf(macroResearch.queryMacroRatesSnapshot),
    queryPolicyPath: fnOf(macroResearch.queryPolicyPath),
    queryMarketDivergence: fnOf(marketWatch.queryMarketDivergence),
    queryCapitalConditionsSnapshot: fnOf(fundsLedger.queryCapitalConditionsSnapshot),
    queryFearGreedSnapshot: fnOf(sentiment.queryFearGreedSnapshot),
    querySentimentOptionsCard: fnOf(sentiment.querySentimentOptionsCard),
    queryFundingRateHistory: fnOf(funding.queryFundingRateHistory),
    queryOpenInterestHistory: fnOf(funding.queryOpenInterestHistory),
    queryCrossAssetSnapshot: fnOf(marketWatch.queryCrossAssetSnapshot),
    getSourceHealth: undefined,
    getCrossAssetQueryFailure: fnOf(marketWatch.getCrossAssetQueryFailure)
  }

  const context = await buildMarketAnalysisContext({ eventGroupId: input.eventGroupId, asOf: input.asOf }, queryService as never)
  if (context.state !== 'available') throw new Error(context.errorCode)
  return {
    asOf: context.asOf,
    dataCutoff: context.dataCutoff,
    facts: [...context.facts] as AgentFact<AnalysisDomain>[],
    caveats: new Set(context.caveats),
    evidenceRefs: [...context.evidenceRefs] as AgentEvidenceRef[],
    missingDomains: [...context.missingDomains]
  }
}

/** 把上下文装订成平台冻结快照（与旧档同一套 prepareSnapshot 流程）。 */
export async function prepareSixDomainSnapshot(input: Readonly<{
  run: Readonly<{ eventGroupId: string; snapshotId: string; policyVersion: string }>
  now: () => string
  asOf: string
  context: SixDomainContext
  profileId: string
  policyVersionFallback: string
}>): Promise<EvidenceSnapshot> {
  const { prepareSnapshot } = await import('@platform/ai/analysis-run/run/snapshotPreparation')
  const preparedContext = {
    profileId: input.profileId,
    asOf: input.context.asOf,
    dataCutoff: input.context.dataCutoff,
    facts: [...input.context.facts].sort((left, right) =>
      left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId)),
    missingDomains: [...input.context.missingDomains],
    caveats: [...input.context.caveats].sort(),
    evidenceRefs: [...input.context.evidenceRefs].sort((left, right) => left.evidenceRefId.localeCompare(right.evidenceRefId))
  }
  const prepared = await prepareSnapshot({
    listSnapshots: () => [],
    readItems: () => [],
    buildContext: async () => preparedContext,
    enrichEventEvidence: async value => value,
    enrichNewsSentiment: async value => value,
    enrichTriggeredNews: async value => ({ context: value })
  }, { eventGroupId: input.run.eventGroupId, asOf: input.asOf })
  if ('state' in prepared) throw new Error(prepared.errorCode)

  const runSnapshotId = input.run.snapshotId.trim()
  const policyVersion = input.run.policyVersion.trim() === '' ? input.policyVersionFallback : input.run.policyVersion
  return Object.freeze({
    id: runSnapshotId === '' ? `mi-es-${globalThis.crypto.randomUUID()}` : runSnapshotId,
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    eventGroupId: input.run.eventGroupId,
    asOf: prepared.context.asOf,
    dataCutoff: prepared.context.dataCutoff,
    snapshotHash: prepared.snapshotHash,
    profileId: prepared.context.profileId,
    facts: prepared.context.facts as readonly AgentFact<AnalysisDomain>[],
    missingDomains: prepared.context.missingDomains,
    caveats: prepared.context.caveats,
    evidenceRefs: prepared.context.evidenceRefs as readonly AgentEvidenceRef[],
    sourceHealth: [],
    createdAt: input.now(),
    policyVersion
  })
}
