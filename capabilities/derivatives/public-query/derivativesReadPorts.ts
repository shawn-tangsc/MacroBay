import {
  fundingRateHistoryPolicy,
  type FundingRateHistoryQueryInput
} from '../contracts/fundingRateHistoryContracts'
import type { FundingDomainQueryService } from '../contracts/fundingDomainQueryService'
import type { FuturesCrowdingSnapshotData } from '../contracts/futuresCrowdingFacts'
import type { DerivativesAnalysisExtras } from '../contracts/derivativesAnalysisExtras'
import type { FootprintDensityResult } from '../contracts/footprintDensity'
import type { LiquidationMapReferenceResult } from '../contracts/liquidationMapReference'
import type { LongShortRatioResult } from '../contracts/longShortRatio'
import { openInterestUnavailable } from '../contracts/openInterestHistory'
import { queryFundingRateHistoryAsync } from '../funding-rate/fundingRateHistoryQuery'
import { queryOpenInterestHistoryAsync } from '../open-interest/openInterestHistoryQuery'
import type { FundingRateHistoryStore } from '../store/fundingRateHistoryStore'
import type { PerpetualPositioningStore } from '../store/perpetualPositioningStore'
import type { PerpMarkPriceReader } from '../contracts/perpMarkPrice'
import { notWiredPerpMarkPriceReader } from '../perp-mark-price/perpMarkPriceRead'
import {
  createDerivativesCockpitReadPorts,
  type DerivativesCockpitReadPorts
} from './derivativesCockpitReadPorts'

/**
 * derivatives 的进程内公开读口对象（§4.1.19 ① / §4.1.20.2，manifest `readPorts` 指向这里）。
 *
 * 本能力对外只提供 `funding` 一域：资金费率历史、永续持仓历史与合约拥挤度快照
 * （`FundingDomainQueryService` 的四个成员）。查询本体在本包（`funding-rate/`、`open-interest/`、
 * `futures-crowding/`），存储与是否接入拥挤度源由装配注入：`configureDerivativesReadPorts`。
 *
 * 未配置时按产品旧口径回复显式 unavailable（同一失败码），不当成空读数；`hasFuturesCrowding`
 * 回答 false（没配拥挤度源时一次请求都不发）。读口对象不做可导出的 setter，装配只调配置函数。
 */
export type DerivativesReadPortInput = Readonly<{
  fundingRateHistoryStore?: Pick<FundingRateHistoryStore, 'read'>
  perpetualPositioningStore?: Pick<PerpetualPositioningStore, 'read'>
  /** 这台机器有没有配 0xRouter（合约拥挤度三项共用一份凭据）。 */
  hasFuturesCrowding?: () => boolean
  /** 只读库的合约拥挤度快照（不现取）；缺省表示没有这条读口。 */
  queryFuturesCrowdingSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<FuturesCrowdingSnapshotData>
  /**
   * IPC handler 的读口（manifest `ipc` / §4.1.19 ④）。产品/装配把现成读口按这个最小形状传入；
   * 缺省时对应 handler 回显式 unavailable，不从别的读数顶替。
   */
  queryCockpitReadings?: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<unknown>
  queryCockpitExtras?: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<unknown>
  queryLongShortRatio?: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LongShortRatioResult>
  queryLiquidationMapReference?: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LiquidationMapReferenceResult>
  queryFootprintDensity?: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<FootprintDensityResult>
  /** data-sources 采集作业按源开关触发的刷新口（由本能力自建读口构造）。 */
  sourceRefresh?: DerivativesSourceRefreshPort
  /** X4 derivatives 分析读数（premiumIndex/强平带/分位）；缺省时投影跳过，不补假数。 */
  queryAnalysisExtras?: (input: Readonly<{ asOf: string }>) => Promise<DerivativesAnalysisExtras>
  /** 币永续标记价读口（辰龙同源价 B1a）：装配注入；缺省回显式 not-wired。 */
  perpMarkPriceReader?: PerpMarkPriceReader
}>

export type DerivativesSourceRefreshPort = Readonly<{
  fundingRateHistory?: Readonly<{ refresh: () => Promise<unknown> }>
  openInterest?: Readonly<{
    refresh: (input?: Readonly<{ log?: (entry: Readonly<{ level: 'warn'; message: string }>) => void | Promise<void> }>) => Promise<unknown>
  }>
}>

export type DerivativesReadPorts = DerivativesCockpitReadPorts & Readonly<{
  funding: FundingDomainQueryService
  readPerpMarkPriceAt: PerpMarkPriceReader['readPerpMarkPriceAt']
  readPerpMarkPrice: PerpMarkPriceReader['readPerpMarkPrice']
  readonly sourceRefresh?: DerivativesSourceRefreshPort
}>

/** IPC handler 用的同一份绑定（不在 manifest `readPorts` 对象上，保持对外形状仍是 `{ funding }`）。 */
export type DerivativesQueryReadServices = Readonly<{
  funding: FundingDomainQueryService
  queryCockpitReadings: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<unknown>
  queryCockpitExtras: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<unknown>
  queryLongShortRatio: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LongShortRatioResult>
  queryLiquidationMapReference: (
    input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>
  ) => Promise<LiquidationMapReferenceResult>
  queryFootprintDensity: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<FootprintDensityResult>
}>

const UNAVAILABLE_FUNDING: FundingDomainQueryService = Object.freeze({
  queryFundingRateHistory: async () => ({
    state: 'unavailable' as const,
    failureCode: fundingRateHistoryPolicy.unavailableFailureCode
  }),
  queryOpenInterestHistory: async () => openInterestUnavailable(),
  hasFuturesCrowding: () => false,
  queryFuturesCrowdingSnapshot: async () => ({ state: 'unavailable' as const })
})

const UNAVAILABLE_COCKPIT_READINGS = Object.freeze({
  state: 'unavailable' as const,
  failureCode: 'cockpit-readings-query-unavailable'
})
const UNAVAILABLE_COCKPIT_EXTRAS = Object.freeze({
  state: 'unavailable' as const,
  failureCode: 'cockpit-extras-query-unavailable'
})
const UNAVAILABLE_LONG_SHORT_RATIO: LongShortRatioResult = Object.freeze({
  state: 'unavailable',
  failureCode: 'long-short-ratio-query-unavailable'
})
const UNAVAILABLE_LIQUIDATION_MAP: LiquidationMapReferenceResult = Object.freeze({
  state: 'unavailable',
  failureCode: 'liquidation-map-reference-query-unavailable'
})
const UNAVAILABLE_FOOTPRINT: FootprintDensityResult = Object.freeze({
  state: 'unavailable',
  failureCode: 'footprint-density-query-unavailable'
})

function createFundingReadPort(input: DerivativesReadPortInput): FundingDomainQueryService {
  return Object.freeze({
    queryFundingRateHistory: async (queryInput) => input.fundingRateHistoryStore === undefined
      ? { state: 'unavailable' as const, failureCode: fundingRateHistoryPolicy.unavailableFailureCode }
      : queryFundingRateHistoryAsync({ ...queryInput, store: input.fundingRateHistoryStore }),
    queryOpenInterestHistory: async (queryInput) => input.perpetualPositioningStore === undefined
      ? openInterestUnavailable()
      : queryOpenInterestHistoryAsync({ ...queryInput, store: input.perpetualPositioningStore }),
    hasFuturesCrowding: () => input.hasFuturesCrowding?.() ?? false,
    queryFuturesCrowdingSnapshot: async (queryInput) => input.queryFuturesCrowdingSnapshot === undefined
      ? { state: 'unavailable' as const }
      : input.queryFuturesCrowdingSnapshot(queryInput),
    ...(input.queryAnalysisExtras === undefined
      ? {}
      : { queryAnalysisExtras: (queryInput: Readonly<{ asOf: string }>) => input.queryAnalysisExtras!(queryInput) })
  })
}

export function createDerivativesReadPorts(input: DerivativesReadPortInput = {}): DerivativesReadPorts {
  const funding = createFundingReadPort(input)
  const perpMarkPrice = input.perpMarkPriceReader ?? notWiredPerpMarkPriceReader
  const cockpit = createDerivativesCockpitReadPorts(input)
  return Object.freeze({
    funding,
    ...cockpit,
    readPerpMarkPriceAt: (query) => perpMarkPrice.readPerpMarkPriceAt(query),
    readPerpMarkPrice: (query) => perpMarkPrice.readPerpMarkPrice(query)
  })
}

export function createDerivativesQueryReadServices(
  input: DerivativesReadPortInput = {}
): DerivativesQueryReadServices {
  return Object.freeze({
    funding: createFundingReadPort(input),
    queryCockpitReadings: input.queryCockpitReadings ?? (async () => UNAVAILABLE_COCKPIT_READINGS),
    queryCockpitExtras: input.queryCockpitExtras ?? (async () => UNAVAILABLE_COCKPIT_EXTRAS),
    queryLongShortRatio: input.queryLongShortRatio ?? (async () => UNAVAILABLE_LONG_SHORT_RATIO),
    queryLiquidationMapReference: input.queryLiquidationMapReference ?? (async () => UNAVAILABLE_LIQUIDATION_MAP),
    queryFootprintDensity: input.queryFootprintDensity ?? (async () => UNAVAILABLE_FOOTPRINT)
  })
}

let configuredReadPort: DerivativesReadPorts | undefined
let configuredServices: DerivativesQueryReadServices | undefined
let configuredSourceRefresh: DerivativesSourceRefreshPort | undefined
const defaultServices = createDerivativesQueryReadServices()

/** 平台/产品装配在启动时绑定一次；传 `undefined` 只供用例清理。 */
export function configureDerivativesReadPorts(input: DerivativesReadPortInput | undefined): void {
  const services = input === undefined ? undefined : createDerivativesQueryReadServices(input)
  configuredServices = services
  configuredSourceRefresh = input?.sourceRefresh
  const perpMarkPrice = input?.perpMarkPriceReader ?? notWiredPerpMarkPriceReader
  configuredReadPort = services === undefined
    ? undefined
    : Object.freeze({
        funding: services.funding,
        ...createDerivativesCockpitReadPorts({
          queryCockpitReadings: services.queryCockpitReadings,
          queryCockpitExtras: services.queryCockpitExtras,
          queryLongShortRatio: services.queryLongShortRatio,
          queryFootprintDensity: services.queryFootprintDensity
        }),
        readPerpMarkPriceAt: (query) => perpMarkPrice.readPerpMarkPriceAt(query),
        readPerpMarkPrice: (query) => perpMarkPrice.readPerpMarkPrice(query)
      })
}

export function derivativesReadPortsConfigured(): boolean {
  return configuredReadPort !== undefined
}

/** IPC 注册（`configureDerivativesRuntime`）与 handler 共用的读口访问器；未绑定时回显式 unavailable。 */
export function derivativesQueryReadServices(): DerivativesQueryReadServices {
  return configuredServices ?? defaultServices
}

function fundingReadPort(): FundingDomainQueryService {
  return configuredReadPort?.funding ?? UNAVAILABLE_FUNDING
}

const defaultCockpitReadPorts = createDerivativesCockpitReadPorts()

function cockpitReadPorts(): DerivativesCockpitReadPorts {
  return configuredReadPort ?? defaultCockpitReadPorts
}

/** manifest `readPorts` 指向的对象：其他能力经 `ports.readPorts.get('derivatives')` 取 `funding`。 */
export const derivativesReadPorts: DerivativesReadPorts = Object.freeze({
  funding: Object.freeze({
    queryFundingRateHistory: (input: FundingRateHistoryQueryInput) =>
      fundingReadPort().queryFundingRateHistory(input),
    queryOpenInterestHistory: (input: Readonly<{ asOf: string; window: unknown; includeDailyCloses?: boolean }>) =>
      fundingReadPort().queryOpenInterestHistory(input),
    hasFuturesCrowding: () => fundingReadPort().hasFuturesCrowding?.() ?? false,
    queryFuturesCrowdingSnapshot: (input: Readonly<{ asOf: string }>) => {
      const port = fundingReadPort()
      if (port.queryFuturesCrowdingSnapshot === undefined) {
        return Promise.resolve({ state: 'unavailable' as const })
      }
      return port.queryFuturesCrowdingSnapshot(input)
    },
    get queryAnalysisExtras() {
      const port = fundingReadPort()
      return port.queryAnalysisExtras === undefined
        ? undefined
        : (input: Readonly<{ asOf: string }>) => port.queryAnalysisExtras!(input)
    }
  }),
  readCockpitReadings: (input) => cockpitReadPorts().readCockpitReadings(input),
  readCockpitExtras: (input) => cockpitReadPorts().readCockpitExtras(input),
  readLiquidationBars: (input) => cockpitReadPorts().readLiquidationBars(input),
  queryLongShortRatio: (input) => cockpitReadPorts().queryLongShortRatio(input),
  queryFootprintDensity: (input) => cockpitReadPorts().queryFootprintDensity(input),
  readPerpMarkPriceAt: (input) => {
    const port = configuredReadPort?.readPerpMarkPriceAt ?? notWiredPerpMarkPriceReader.readPerpMarkPriceAt
    return port(input)
  },
  readPerpMarkPrice: (input) => {
    const port = configuredReadPort?.readPerpMarkPrice ?? notWiredPerpMarkPriceReader.readPerpMarkPrice
    return port(input)
  },
  get sourceRefresh() {
    return configuredSourceRefresh
  }
})
