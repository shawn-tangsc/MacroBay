/**
 * 分析上下文与各域投影共用的只读语义：域闭集、查询状态闭集、单域观测与合并/兜底。
 *
 * 这些形状不属于某一个能力的数据系列：briefing 的分析契约、各能力的域投影（跨资产、宏观、
 * 资金、情绪）以及产品上下文装配都读同一份。定义只在这里有一处；原路径只做兼容转出。
 */
import type { AnalysisFreshness } from '@platform/ai/analysis-run/contracts/analysisOutput'
import type { AgentEvidenceRef, AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'

export const MARKET_ANALYSIS_QUERY_STATES = Object.freeze([
  'available',
  'empty',
  'stale',
  'unavailable',
  'missing',
  'not-comparable'
] as const)

export type MarketAnalysisQueryState = typeof MARKET_ANALYSIS_QUERY_STATES[number]
export type AnalysisDomain = 'macro' | 'capital' | 'sentiment' | 'funding' | 'cross-asset'

/**
 * 一次跨域投影的累加器：event-watch 自己不能 import 依赖它的四个域（会成环），
 * 由各能力在自己的 readPorts 上暴露 `projectAnalysisContext`，event-watch 经 `readPorts.get(id)` 逐个调用。
 */
export type AnalysisContextProjectionInput<TDomain extends string = AnalysisDomain> = Readonly<{
  asOf: string
  facts: AgentFact<TDomain>[]
  evidenceRefs: Map<string, AgentEvidenceRef>
  caveats: Set<string>
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
}>

/** 一个能力把自己的读数并入分析上下文的公开投影（注册在能力 readPorts 的 `projectAnalysisContext`）。 */
export type AnalysisContextProjection = (input: AnalysisContextProjectionInput) => Promise<void> | void

/** 反向依赖 event-watch 的四个域：它们各自在 readPorts 上挂 `projectAnalysisContext`。 */
export const ANALYSIS_CONTEXT_DOMAIN_CAPABILITIES = Object.freeze([
  'market-watch',
  'derivatives',
  'funds-ledger',
  'sentiment'
] as const)

/**
 * event-watch 经统一端口组装「其余四域」投影：逐个取 `readPorts.get(id).projectAnalysisContext`，
 * 有就调、没挂就不调（不 import 能力根入口，避免与 dependsOn 成环）。平台端口不承载领域回调。
 */
export async function projectAnalysisContextFromReadPorts(
  readPorts: Readonly<{ get<T = unknown>(capabilityId: string): T | undefined }>,
  input: AnalysisContextProjectionInput
): Promise<void> {
  for (const capabilityId of ANALYSIS_CONTEXT_DOMAIN_CAPABILITIES) {
    const projection = readPorts.get<Readonly<{ projectAnalysisContext?: AnalysisContextProjection }>>(capabilityId)?.projectAnalysisContext
    if (projection !== undefined) await projection(input)
  }
}

/** One domain's runtime read state: what the queries answered, and how many facts came back. */
export type MarketAnalysisDomainObservation = Readonly<{
  queryState: MarketAnalysisQueryState
  freshness: AnalysisFreshness
  factCount: number
  evidenceCount: number
  caveats: readonly string[]
}>

export function observation(
  queryState: MarketAnalysisQueryState,
  freshness: AnalysisFreshness,
  factCount: number,
  evidenceCount: number,
  caveats: readonly string[]
): MarketAnalysisDomainObservation {
  return { queryState, freshness, factCount, evidenceCount, caveats }
}

/**
 * How much one domain's sources have to say, weakest first.
 *
 * A domain can have more than one producer — the macro domain is answered by the economic calendar
 * *and* by the collected macro snapshot and the FRED daily block — while the matrix carries one
 * `queryState` per domain. The state shown has to be the strongest truthful statement about the
 * domain rather than whichever producer happened to run last: a working FRED read must not be erased
 * by an unwired calendar, and an unavailable calendar must not hide behind an empty one.
 */
const QUERY_STATE_STRENGTH: Readonly<Record<MarketAnalysisQueryState, number>> = Object.freeze({
  unavailable: 0, missing: 1, empty: 2, stale: 3, 'not-comparable': 4, available: 5
})

/**
 * Merges one domain observation into the accumulator.
 *
 * Fact counts add up and caveats union without duplicates, so a gap another producer reported stays
 * named even when the domain is available overall. The query state — and, with it, the freshness
 * that describes *that* state — is the stronger of the two: a stale calendar cannot label a fresh
 * FRED read as stale.
 */
export function mergeDomainObservation(
  current: MarketAnalysisDomainObservation | undefined,
  incoming: MarketAnalysisDomainObservation
): MarketAnalysisDomainObservation {
  if (!current) return incoming
  const incomingWins = QUERY_STATE_STRENGTH[incoming.queryState] > QUERY_STATE_STRENGTH[current.queryState]
  return Object.freeze({
    queryState: incomingWins ? incoming.queryState : current.queryState,
    freshness: incomingWins ? incoming.freshness : current.freshness,
    factCount: current.factCount + incoming.factCount,
    evidenceCount: current.evidenceCount + incoming.evidenceCount,
    caveats: Object.freeze([...new Set([...current.caveats, ...incoming.caveats])])
  })
}

/**
 * 一次域投影的成败落成观测：抛错就是 `unavailable` + `query-unavailable`。
 *
 * 从 `marketAnalysisContextQuery` 抽出来（那份是体积基线、只许变短）：它与 `observation` 是同一件事
 * 的两半——一个造观测、一个接住投影的异常。
 */
export function safeProject(
  project: () => void,
  observations: Partial<Record<string, MarketAnalysisDomainObservation>>,
  domain: string,
  unavailableCaveat: string
): void {
  try {
    project()
  } catch {
    observations[domain] = observation('unavailable', 'unavailable', 0, 0, [unavailableCaveat])
  }
}
