import type { CapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import type { MarketStateReadPorts } from '../analysis/marketStateSnapshot'
import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'
import { dashboardFeedStatusPublicPolicy } from '../contracts/dashboardFeedStatusContracts'
import { macroMarketSnapshotPublicPolicy } from '../contracts/macroMarketSnapshotContracts'
import {
  divergenceUnavailable, isCanonicalDivergenceTime, isMarketDivergenceResult
} from '../contracts/marketDivergence'
import { MARKET_WATCH_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { macroMarketPolicy } from '../macro-market/macroMarketPolicy'
import { queryMarketDivergenceFromReadPorts } from '../public-query/divergenceReadPortQuery'
import { createDashboardFeedStatusIpcHandler, createMacroMarketSnapshotIpcHandler } from './macroMarketIpc'
import { createCrossAssetIpcHandlers, type CrossAssetIpcDeps } from './registerCrossAssetIpc'
import {
  emptyDrawingsResult,
  MARKET_KLINE_IPC_METHODS,
  unavailableKlineResult,
  type KlineDrawingsResult,
  type KlineQueryResult
} from '../kline/klineContracts'

/**
 * market-watch 的 IPC 自注册（manifest `ipc` 的 11 条通道）。
 *
 * `configureMarketWatchRuntime(ports)` 调一次，平台按统一端口给 `ipc.register`； handler
 * 里拿的 cross-asset runtime/query/configuration、本能力读口与保留期目标都**在调用时现取**
 * （晚绑定）：configure 早于产品/装配的 crossAsset 装配执行也不会拿到空对象。
 */
export type MarketWatchCrossAssetIpcState = Readonly<{
  runtime?: CrossAssetIpcDeps['runtime']
  query?: CrossAssetIpcDeps['query']
  configuration: CrossAssetIpcDeps['configuration']
  now: () => number
}>

let crossAssetState: MarketWatchCrossAssetIpcState | undefined
const configuredProducts = new Set<string>()

/** 统一装配建好跨资产运行时/查询/配置后登记（晚绑定）。 */
export function configureMarketWatchCrossAssetIpcState(state: MarketWatchCrossAssetIpcState | undefined): void {
  crossAssetState = state
}

/** 这条产品是否已由本能力的 configure 自注册过 IPC（内部装配避免重复登记）。 */
export function marketWatchIpcConfiguredFor(productId: string): boolean {
  return configuredProducts.has(productId)
}

/** configure(undefined) 清理用例/重装配状态；只清本能力的内存登记，不碰产品 IPC 表。 */
export function resetMarketWatchIpcRegistration(): void {
  configuredProducts.clear()
  crossAssetState = undefined
}

export type MarketWatchIpcRegistrationInput = Readonly<{
  register: ProductIpcRegistrar
  productId: string
  reads: () => MarketStateReadPorts | undefined
  readPorts?: CapabilityReadPortLookup
  kline?: Readonly<{
    query: (payload: unknown) => Promise<KlineQueryResult>
    handleDrawings: (payload: unknown) => Promise<KlineDrawingsResult>
  }>
}>

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined
}

type DataSourcesReadPort = Readonly<{
  crossAssetProfiles?: Readonly<{ resolveProfile?: (sourceId: string) => Promise<unknown> }>
  sourceCredentials?: Readonly<{ getByRef?: (ref: string) => Promise<unknown> }>
}>

/** 宏观行情源是否启用/有凭据：从 data-sources 读口取，缺失时按未启用（与旧 `macroMarketReadiness` 同义）。 */
async function macroMarketReadinessOf(
  readPorts: CapabilityReadPortLookup | undefined
): Promise<Readonly<{ enabled: boolean; hasCredential: boolean }>> {
  try {
    const dataSources = readPorts?.get<DataSourcesReadPort>('data-sources')
    const resolveProfile = dataSources?.crossAssetProfiles?.resolveProfile
    if (resolveProfile === undefined) return { enabled: false, hasCredential: false }
    const profile = recordOf(await resolveProfile(macroMarketPolicy.sourceId))
    const credentialRef = typeof profile?.credentialRef === 'string' && profile.credentialRef !== ''
      ? profile.credentialRef
      : undefined
    const getByRef = dataSources?.sourceCredentials?.getByRef
    const credential = credentialRef !== undefined && getByRef !== undefined
      ? recordOf(await getByRef(credentialRef))
      : undefined
    return { enabled: profile?.enabled === true, hasCredential: Boolean(credential?.apiKey) }
  } catch {
    return { enabled: false, hasCredential: false }
  }
}

function divergenceAsOf(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const keys = Object.keys(payload)
  if (keys.length !== 1 || keys[0] !== 'asOf') return undefined
  const asOf = (payload as { asOf?: unknown }).asOf
  return typeof asOf === 'string' && isCanonicalDivergenceTime(asOf) ? asOf : undefined
}

/**
 * 注册本包 manifest 声明的 11 条 IPC：
 * - 8 条 cross-asset（读 `configureMarketWatchCrossAssetIpcState` 登记的运行时）；
 * - 宏观市场快照（能力读口 + data-sources 源的启用/凭据状态）；
 * - 看板来源状态（能力读口）；
 * - 背离公开查询（能力读口里的 `queryMarketDivergence({asOf})`，或按统一 `readPorts` 拼腿）。
 */
export function registerMarketWatchIpcHandlers(input: MarketWatchIpcRegistrationInput): void {
  if (configuredProducts.has(input.productId)) return
  const register = (method: string, handler: (payload: unknown) => unknown | Promise<unknown>): void => {
    input.register(input.productId, method, handler)
  }
  const macroMarketSnapshotQuery = (payload?: { dollarSourceId?: string }): MacroMarketSnapshot => {
    const snapshot = input.reads()?.queryMacroMarketSnapshot(payload)
    if (snapshot === undefined) throw new Error('macro-market-snapshot-unavailable')
    return snapshot
  }

  const lazyCrossAssetDeps: CrossAssetIpcDeps = {
    get runtime() {
      return crossAssetState?.runtime
    },
    get query() {
      return crossAssetState?.query
    },
    get configuration() {
      return crossAssetState?.configuration as CrossAssetIpcDeps['configuration']
    },
    now: () => crossAssetState?.now() ?? Date.now()
  }
  for (const [method, handler] of Object.entries(createCrossAssetIpcHandlers(lazyCrossAssetDeps))) {
    register(method, handler)
  }

  register(macroMarketSnapshotPublicPolicy.method, createMacroMarketSnapshotIpcHandler({
    snapshot: inputPayload => macroMarketSnapshotQuery(inputPayload),
    readiness: () => macroMarketReadinessOf(input.readPorts)
  }))

  register(dashboardFeedStatusPublicPolicy.method, createDashboardFeedStatusIpcHandler({
    status: async () => {
      const feedStatus = input.reads()?.dashboardFeedStatus
      if (feedStatus === undefined) throw new Error('dashboard-feed-status-unavailable')
      return feedStatus.status()
    }
  }))

  register(MARKET_WATCH_PUBLIC_QUERY_METHODS.queryMarketDivergence, async (payload) => {
    try {
      const asOf = divergenceAsOf(payload)
      if (asOf === undefined) return divergenceUnavailable('bad-payload')
      const fromReads = input.reads()?.queryMarketDivergence
      const value = fromReads !== undefined
        ? await fromReads({ asOf })
        : input.readPorts !== undefined
          ? await queryMarketDivergenceFromReadPorts(input.readPorts, { asOf })
          : divergenceUnavailable('query-failed')
      return isMarketDivergenceResult(value, asOf) ? value : divergenceUnavailable('bad-answer')
    } catch {
      return divergenceUnavailable('query-failed')
    }
  })

  register(MARKET_KLINE_IPC_METHODS.query, async payload => {
    if (input.kline === undefined) return unavailableKlineResult(payload, 'storage-unavailable', Date.now())
    try {
      return await input.kline.query(payload)
    } catch {
      return unavailableKlineResult(payload, 'storage-unavailable', Date.now())
    }
  })
  register(MARKET_KLINE_IPC_METHODS.drawings, async payload => {
    if (input.kline === undefined) return emptyDrawingsResult('storage-unavailable')
    try {
      return await input.kline.handleDrawings(payload)
    } catch {
      return emptyDrawingsResult('storage-unavailable')
    }
  })

  configuredProducts.add(input.productId)
}
