import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { MARKET_ANALYSIS_CONTRACT_POLICY, fact, type AnalysisDomain } from '@capabilities/shared-contracts'

import { buildSixDomainContext, fnOf, prepareSixDomainSnapshot } from './sixDomainContext'
import { marketOpenRuntimePorts } from './sessionOpenSnapshot'

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'
const MARKET_OPEN_POLICY_VERSION = 'cryptoMarketAnalysisTriggerPolicy.v1'

type AnyReadPort = Readonly<Record<string, unknown>>

type OriginalRevision = Readonly<{
  recordId: string
  version: number
  publishedAt: string
  instruments: readonly Readonly<{
    instrument: string
    keyLevels?: { above?: { price: number } | null; below?: { price: number } | null }
    horizons: readonly Readonly<{
      horizon: string
      direction: string
      allocation: string | null
      watchpoints?: readonly { text: string }[]
    }>[]
    why?: { text: string }
    counterEvidence?: { text: string }
    weighBack?: string
    impactOnInstrument?: string
  }>[]
}>

type IntradayAnomalyLike = Readonly<{
  ruleId: string
  ruleVersion: string
  asset: string
  triggerKey: string
  createdAt: string
  closeAt?: string
  observedAt?: string
  observedValue?: number
  threshold?: string
  facts?: Readonly<Record<string, unknown>>
}>

function addOriginalFacts(
  facts: AgentFact<AnalysisDomain>[],
  revision: OriginalRevision,
  asOf: string
): void {
  const sourceId = 'market-open-verdicts'
  const add = (subject: string, metric: string, value: string | number | null): void => {
    facts.push(fact<AnalysisDomain>('cross-asset', subject, metric, value, null, sourceId, revision.publishedAt, asOf, 'comparable'))
  }
  for (const verdict of revision.instruments) {
    const subject = verdict.instrument.toUpperCase()
    const main = verdict.horizons.find(horizon => horizon.horizon === '24h')
    add(subject, 'original-direction-24h', main?.direction ?? 'no-call')
    add(subject, 'original-allocation-24h', main?.allocation ?? 'none')
    add(subject, 'original-published-at', revision.publishedAt)
    add(subject, 'original-version', revision.version)
    add(subject, 'original-why', verdict.why?.text ?? '')
    if (verdict.keyLevels?.above?.price !== undefined) add(subject, 'original-key-level-above', verdict.keyLevels.above.price)
    if (verdict.keyLevels?.below?.price !== undefined) add(subject, 'original-key-level-below', verdict.keyLevels.below.price)
    if (verdict.counterEvidence?.text !== undefined) add(subject, 'original-counter-evidence', verdict.counterEvidence.text)
    if (verdict.weighBack !== undefined) add(subject, 'original-weigh-back', verdict.weighBack)
    if (verdict.impactOnInstrument !== undefined) add(subject, 'original-impact-on-instrument', verdict.impactOnInstrument)
    const watchpoint = main?.watchpoints?.[0]?.text
    if (watchpoint !== undefined) add(subject, 'original-watchpoint-24h', watchpoint)
  }
}

function addAnomalyFacts(
  facts: AgentFact<AnalysisDomain>[],
  anomalies: readonly IntradayAnomalyLike[],
  asOf: string
): void {
  const sourceId = 'market-open-intraday-anomaly'
  for (const anomaly of anomalies) {
    const subject = anomaly.asset === 'market' ? 'MARKET' : anomaly.asset.toUpperCase()
    const observedAt = anomaly.closeAt ?? anomaly.observedAt ?? anomaly.createdAt
    const add = (metric: string, value: string | number | null): void => {
      facts.push(fact<AnalysisDomain>('cross-asset', subject, metric, value, null, sourceId, observedAt, asOf, 'comparable'))
    }
    add('anomaly-rule', anomaly.ruleId)
    add('anomaly-rule-version', anomaly.ruleVersion)
    add('anomaly-trigger-key', anomaly.triggerKey)
    add('anomaly-created-at', anomaly.createdAt)
    if (anomaly.closeAt !== undefined) add('anomaly-close-at', anomaly.closeAt)
    if (anomaly.observedAt !== undefined) add('anomaly-observed-at', anomaly.observedAt)
    if (anomaly.observedValue !== undefined) add('anomaly-observed-value', anomaly.observedValue)
    if (anomaly.threshold !== undefined) add('anomaly-threshold', anomaly.threshold)
    for (const [key, value] of Object.entries(anomaly.facts ?? {})) {
      if (typeof value === 'number' || typeof value === 'string') add(`anomaly-fact-${key}`, value)
      else if (typeof value === 'boolean') add(`anomaly-fact-${key}`, value ? 'true' : 'false')
    }
  }
}

/**
 * 盘中复判快照：原已发布版本（只读）+ 本次触发的异动事实 + 触发时点最新六域读数。
 * run 的 triggerEventKey/eventGroupId 解出 reviewId（Agent 框架入队时写入），不自己切字符串。
 */
export async function buildIntradayReviewSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = marketOpenRuntimePorts()
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const asOf = input.now
  const marketOpen = runtime.readPorts.get<AnyReadPort>('market-open')
  const queryReview = fnOf<(input: Readonly<{ triggerEventKey?: string | null; eventGroupId?: string | null }>) => Promise<unknown>>(
    marketOpen?.queryMarketOpenIntradayReviewForRun
  )
  if (queryReview === undefined) throw new Error('intraday-review-read-port-missing')
  const result = await queryReview({
    triggerEventKey: input.run.triggerEventKey ?? null,
    eventGroupId: input.run.eventGroupId
  }) as { state?: string; reasonCode?: string; review?: unknown; anomalies?: readonly IntradayAnomalyLike[]; revision?: OriginalRevision }
  if (result.state !== 'available' || result.revision === undefined) {
    throw new Error(`intraday-review-context-${result.state === 'unreadable' ? 'unreadable' : 'missing'}`)
  }

  const context = await buildSixDomainContext(runtime, { eventGroupId: input.run.eventGroupId, asOf })
  addOriginalFacts(context.facts, result.revision, asOf)
  addAnomalyFacts(context.facts, result.anomalies ?? [], asOf)

  return prepareSixDomainSnapshot({
    run: input.run,
    now: runtime.now,
    asOf,
    context,
    profileId: MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId,
    policyVersionFallback: MARKET_OPEN_POLICY_VERSION
  })
}
