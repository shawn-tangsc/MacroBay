import type { CapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'
import type { AnalysisOrchestratorRepository } from '../run/orchestratorRepository'
import { assembleSignalAnalysisRead } from '../store/signalAnalysisRead'

/**
 * 平台 AR 查询分发：把各能力经 `readPorts` 暴露的只读查询汇成一个统一对象，
 * 替代产品 `public-query/` 里的服务壳。平台不 import 能力，返回类型按结构开放（unknown），
 * 领域结果类型由调用方（产品/能力）自行收窄。
 */
export type CapabilityQueryDispatch = Readonly<{
  queryMarketCalendarMonth: (input: unknown) => unknown
  queryMacroMarketSnapshot: () => unknown
  queryMacroRatesSnapshot: () => unknown
  queryPolicyPath: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  queryMarketDivergence: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  queryFearGreedSnapshot: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  querySentimentOptionsCard: (input: unknown) => Promise<unknown>
  queryFundingRateHistory: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  queryOpenInterestHistory: (input: unknown) => Promise<unknown>
  queryCrossAssetSnapshot: (input: unknown) => Promise<unknown>
  getCrossAssetQueryFailure?: () => string | null
  getSourceHealth: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  getEvidenceExcerpt: (input: unknown) => Promise<unknown>
  queryNewsSentiment: (input: unknown) => Promise<unknown>
  queryModuleSignals: (input: Readonly<{ asOf: string }>) => Promise<readonly unknown[]>
  queryModuleSignalRead: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  hasFuturesCrowding?: () => boolean
  queryFuturesCrowdingSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
}>

type EventWatchPort = Readonly<{ queryMarketCalendarMonth?: (input: unknown) => unknown }>
type MacroResearchPort = Readonly<{
  queryMacroMarketSnapshot?: () => unknown
  queryMacroRatesSnapshot?: () => unknown
  queryPolicyPath?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
}>
type MarketWatchPort = Readonly<{
  queryMacroMarketSnapshot?: () => unknown
  queryCrossAssetSnapshot?: (input: unknown) => Promise<unknown>
  getCrossAssetQueryFailure?: () => string | null
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  queryModuleSignals?: (input: Readonly<{ asOf: string }>) => Promise<readonly unknown[]>
}>
type FundsLedgerPort = Readonly<{ queryCapitalConditionsSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<unknown> }>
type SentimentPort = Readonly<{
  queryFearGreedSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  querySentimentOptionsCard?: (input: unknown) => Promise<unknown>
}>
type DerivativesPort = Readonly<{
  funding?: Readonly<{
    queryFundingRateHistory?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
    queryOpenInterestHistory?: (input: unknown) => Promise<unknown>
    hasFuturesCrowding?: () => boolean
    queryFuturesCrowdingSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  }>
}>
type IntelligencePort = Readonly<{
  queryModuleSignals?: (input: Readonly<{ asOf: string }>) => Promise<readonly unknown[]>
  getSourceHealth?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  getEvidenceExcerpt?: (input: unknown) => Promise<unknown>
  queryNewsSentiment?: (input: unknown) => Promise<unknown>
}>

const UNAVAILABLE = Object.freeze({ state: 'unavailable', failureCode: 'query-unavailable' })
const unavailable = async (): Promise<unknown> => UNAVAILABLE

type ModuleSignalProducerLike = Readonly<{ query: (input: Readonly<{ asOf: string }>) => Promise<readonly unknown[]> }>
const registeredProducers = new Map<string, ModuleSignalProducerLike>()

/** 能力在 configure/bootstrap 时登记自己的模块信号 producer（如新闻判定的情绪信号）。 */
export function registerCapabilityQuerySignalProducer(capabilityId: string, producer: ModuleSignalProducerLike): void {
  registeredProducers.set(capabilityId, producer)
}

export function resetCapabilityQuerySignalProducersForTests(): void {
  registeredProducers.clear()
}

export function createCapabilityQueryDispatch(
  readPorts: CapabilityReadPortLookup,
  options: Readonly<{
    analysisRepository?: AnalysisOrchestratorRepository
    analysisOffByReader?: () => boolean | Promise<boolean>
  }> = {}
): CapabilityQueryDispatch {
  const eventWatch = readPorts.get<EventWatchPort>('event-watch')
  const macroResearch = readPorts.get<MacroResearchPort>('macro-research')
  const marketWatch = readPorts.get<MarketWatchPort>('market-watch')
  const fundsLedger = readPorts.get<FundsLedgerPort>('funds-ledger')
  const sentiment = readPorts.get<SentimentPort>('sentiment')
  const derivatives = readPorts.get<DerivativesPort>('derivatives')
  const intelligence = readPorts.get<IntelligencePort>('intelligence')
  const funding = derivatives?.funding
  const repository = options.analysisRepository

  const queryModuleSignals = async (input: Readonly<{ asOf: string }>): Promise<readonly unknown[]> => {
    const perSource = await Promise.all([
      ...(marketWatch?.queryModuleSignals === undefined ? [] : [marketWatch.queryModuleSignals(input)]),
      ...(intelligence?.queryModuleSignals === undefined ? [] : [intelligence.queryModuleSignals(input)]),
      ...[...registeredProducers.values()].map(async (producer) => {
        try { return await producer.query(input) } catch { return [] }
      })
    ])
    return perSource.flat()
  }

  return Object.freeze({
    queryMarketCalendarMonth: input =>
      eventWatch?.queryMarketCalendarMonth === undefined
        ? { state: 'unavailable', failureCode: 'query-unavailable' }
        : eventWatch.queryMarketCalendarMonth(input),
    queryMacroMarketSnapshot: () =>
      macroResearch?.queryMacroMarketSnapshot?.() ?? marketWatch?.queryMacroMarketSnapshot?.(),
    queryMacroRatesSnapshot: () => macroResearch?.queryMacroRatesSnapshot?.(),
    queryPolicyPath: input => macroResearch?.queryPolicyPath?.(input) ?? unavailable(),
    queryMarketDivergence: input => marketWatch?.queryMarketDivergence?.(input) ?? unavailable(),
    queryCapitalConditionsSnapshot: input => fundsLedger?.queryCapitalConditionsSnapshot?.(input) ?? unavailable(),
    queryFearGreedSnapshot: input => sentiment?.queryFearGreedSnapshot?.(input) ?? unavailable(),
    querySentimentOptionsCard: input => sentiment?.querySentimentOptionsCard?.(input) ?? unavailable(),
    queryFundingRateHistory: input => funding?.queryFundingRateHistory?.(input) ?? unavailable(),
    queryOpenInterestHistory: input => funding?.queryOpenInterestHistory?.(input) ?? unavailable(),
    queryCrossAssetSnapshot: input => marketWatch?.queryCrossAssetSnapshot?.(input) ?? unavailable(),
    ...(marketWatch?.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: marketWatch.getCrossAssetQueryFailure }),
    getSourceHealth: input => intelligence?.getSourceHealth?.(input) ?? unavailable(),
    getEvidenceExcerpt: input => intelligence?.getEvidenceExcerpt?.(input) ?? unavailable(),
    queryNewsSentiment: input => intelligence?.queryNewsSentiment?.(input) ?? unavailable(),
    queryModuleSignals,
    async queryModuleSignalRead(input) {
      const signals = await queryModuleSignals(input)
      if (repository?.listLatestSignalLedgerStates === undefined || repository.getRunsByIds === undefined) {
        return { state: 'unavailable', failureCode: 'contract-invalid' }
      }
      let analysisOffByReader = false
      try { analysisOffByReader = options.analysisOffByReader === undefined ? false : await options.analysisOffByReader() } catch { analysisOffByReader = false }
      return assembleSignalAnalysisRead({
        signals: signals as never,
        droppedInvalid: 0,
        store: {
          listLatestSignalLedgerStates: changeHashes => repository.listLatestSignalLedgerStates!(changeHashes) as never,
          getRunsByIds: ids => repository.getRunsByIds!(ids)
        },
        analysisOffByReader
      })
    },
    ...(funding?.hasFuturesCrowding === undefined ? {} : { hasFuturesCrowding: funding.hasFuturesCrowding }),
    ...(funding?.queryFuturesCrowdingSnapshot === undefined ? {} : { queryFuturesCrowdingSnapshot: funding.queryFuturesCrowdingSnapshot })
  })
}

let currentDispatch: CapabilityQueryDispatch | undefined

/** 平台装配在 configure 能力前登记分发；传 `undefined` 供用例清理。 */
export function configureCurrentCapabilityQueryDispatch(dispatch: CapabilityQueryDispatch | undefined): void {
  currentDispatch = dispatch
}

export function currentCapabilityQueryDispatch(): CapabilityQueryDispatch | undefined {
  return currentDispatch
}

export type AnalysisContextQueryBuilder = (
  input: unknown,
  service: CapabilityQueryDispatch,
  internal?: Readonly<{ triggeredEventKeys?: ReadonlySet<string> }>
) => Promise<unknown>

let contextQueryBuilder: AnalysisContextQueryBuilder | undefined

/** `catalogs/analysisContextQuery` 在模块加载时注册实现；平台只做分发。 */
export function configureAnalysisContextQueryHandler(builder: AnalysisContextQueryBuilder | undefined): void {
  contextQueryBuilder = builder
}

export async function queryAnalysisContext(
  input: unknown,
  internal?: Readonly<{ triggeredEventKeys?: ReadonlySet<string> }>
): Promise<unknown> {
  const dispatch = currentDispatch
  if (contextQueryBuilder === undefined || dispatch === undefined) {
    return { state: 'unavailable', errorCode: 'market-analysis-context-query-unavailable' }
  }
  try {
    return await contextQueryBuilder(input, dispatch, internal)
  } catch {
    return { state: 'unavailable', errorCode: 'market-analysis-context-query-unavailable' }
  }
}
