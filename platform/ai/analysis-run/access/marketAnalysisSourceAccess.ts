import type { AnalysisFreshness } from '../contracts/analysisOutput'

/** 分析域闭集（与能力侧 `AnalysisDomain` 结构一致）。 */
export type AnalysisAccessDomain = 'macro' | 'capital' | 'sentiment' | 'funding' | 'cross-asset'
export type AnalysisAccessAdmission =
  | 'production-ready'
  | 'connected-but-not-agent-tool'
  | 'fixture-only'
  | 'planned'
  | 'blocked'
  | 'temporarily-paused'
export type AnalysisAccessQueryState = 'available' | 'empty' | 'stale' | 'unavailable' | 'missing' | 'not-comparable'

export type MarketAnalysisSourceAccess = Readonly<{
  sourceId: string
  admission: AnalysisAccessAdmission
  publicQueryMethods: readonly string[]
  ipcMethods: readonly string[]
  agentToolAvailable: boolean
  autoTriggerAllowed: boolean
  caveats: readonly string[]
  domains: readonly AnalysisAccessDomain[]
}>

export type MarketAnalysisDomainAccess = Readonly<{
  domain: AnalysisAccessDomain
  sourceIds: readonly string[]
  admission: AnalysisAccessAdmission
  queryState: AnalysisAccessQueryState
  publicQueryMethods: readonly string[]
  ipcMethods: readonly string[]
  agentToolAvailable: boolean
  autoTriggerAllowed: boolean
  asOf: string
  freshness: AnalysisFreshness
  factCount: number
  evidenceCount: number
  caveats: readonly string[]
}>

export type MarketAnalysisDomainAccessMatrix<TInstrument = Readonly<Record<string, unknown>>> = Readonly<{
  asOf: string
  domains: readonly MarketAnalysisDomainAccess[]
  blockedSources: readonly MarketAnalysisSourceAccess[]
  instrumentIdentities: readonly TInstrument[]
}>

export type MarketAnalysisDomainObservationLike = Readonly<{
  queryState: AnalysisAccessQueryState
  freshness: AnalysisFreshness
  factCount: number
  evidenceCount: number
  caveats: readonly string[]
}>

export type MarketAnalysisDomainDefinition = Readonly<{
  domain: AnalysisAccessDomain
  sourceIds: readonly string[]
  admission: AnalysisAccessAdmission
  publicQueryMethods: readonly string[]
  ipcMethods: readonly string[]
}>

export type MarketAnalysisSourceAccessConfig<TInstrument = Readonly<Record<string, unknown>>> = Readonly<{
  matrixDomainOrder: readonly AnalysisAccessDomain[]
  domainDefinitions: readonly MarketAnalysisDomainDefinition[]
  sourceRegistry: readonly MarketAnalysisSourceAccess[]
  instrumentIdentities: readonly TInstrument[]
}>

let configured: MarketAnalysisSourceAccessConfig | undefined

/** 能力/产品装配注入准入数据表；传 `undefined` 供用例清理。 */
export function configureMarketAnalysisSourceAccess(config: MarketAnalysisSourceAccessConfig | undefined): void {
  configured = config === undefined ? undefined : Object.freeze({ ...config })
}

function requiredConfig(): MarketAnalysisSourceAccessConfig {
  if (configured === undefined) throw new Error('analysis-source-access-unconfigured')
  return configured
}

/** 默认观测：未跑查询。 */
export function defaultSourceAccessObservation(domain: AnalysisAccessDomain): MarketAnalysisDomainObservationLike {
  return Object.freeze({
    queryState: domain === 'cross-asset' ? 'not-comparable' : 'missing',
    freshness: 'missing',
    factCount: 0,
    evidenceCount: 0,
    caveats: ['query-not-run']
  })
}

export function buildMarketAnalysisDomainAccessMatrix<TInstrument = Readonly<Record<string, unknown>>>(input: Readonly<{
  asOf: string
  observations?: Partial<Record<AnalysisAccessDomain, MarketAnalysisDomainObservationLike>>
}>): MarketAnalysisDomainAccessMatrix<TInstrument> {
  const config = requiredConfig()
  const observations = input.observations ?? {}
  const domains = config.matrixDomainOrder.map((domain) => {
    const definition = config.domainDefinitions.find((candidate) => candidate.domain === domain)!
    const observation = observations[domain] ?? defaultSourceAccessObservation(domain)
    const sources = config.sourceRegistry.filter((source) => source.domains.includes(domain))
    return Object.freeze({
      ...definition,
      queryState: observation.queryState,
      agentToolAvailable: sources.some((source) => source.agentToolAvailable),
      autoTriggerAllowed: false,
      asOf: input.asOf,
      freshness: observation.freshness,
      factCount: observation.factCount,
      evidenceCount: observation.evidenceCount,
      caveats: Object.freeze([...observation.caveats])
    })
  })
  return Object.freeze({
    asOf: input.asOf,
    domains: Object.freeze(domains),
    blockedSources: config.sourceRegistry.filter((source) => source.admission === 'blocked'),
    instrumentIdentities: config.instrumentIdentities as readonly TInstrument[]
  })
}

export function listMarketAnalysisSourceAccess(): readonly MarketAnalysisSourceAccess[] {
  return requiredConfig().sourceRegistry
}

export function formatMarketAnalysisDataAccessHarness(input: MarketAnalysisDomainAccessMatrix): string {
  return JSON.stringify({
    asOf: input.asOf,
    domains: input.domains.map((domain) => ({
      domain: domain.domain,
      sourceIds: domain.sourceIds,
      admission: domain.admission,
      queryState: domain.queryState,
      agentToolAvailable: domain.agentToolAvailable,
      autoTriggerAllowed: domain.autoTriggerAllowed,
      freshness: domain.freshness,
      factCount: domain.factCount,
      evidenceCount: domain.evidenceCount,
      caveats: domain.caveats
    })),
    sources: listMarketAnalysisSourceAccess()
  })
}

/** 能力工具注册对账：handlerId 去掉产品前缀后按下划线对回工具名。 */
export function compareMarketAnalysisAgentToolRegistration(
  manifestToolNames: readonly string[],
  handlerIds: readonly string[],
  handlerPrefix: string
): Readonly<{ registeredToolCount: number; mismatchCount: number }> {
  const handlerToolNames = handlerIds
    .filter((handlerId) => handlerId.startsWith(handlerPrefix))
    .map((handlerId) => handlerId.slice(handlerPrefix.length).replace(/-/g, '_'))
  const expected = new Set(manifestToolNames)
  const actual = new Set(handlerToolNames)
  const mismatchCount = new Set([...expected, ...actual]).size - [...expected].filter((toolName) => actual.has(toolName)).length
  return Object.freeze({ registeredToolCount: actual.size, mismatchCount })
}
