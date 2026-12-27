import { join } from 'node:path'

import { closeAtUtcDay } from '../cross-asset/closesAtUtcDay'
import type { createCrossAssetRuntime } from '../cross-asset/crossAssetRuntime'
import type { createCrossAssetSourceConfiguration } from '../cross-asset/crossAssetSourceConfiguration'
import type { createCrossAssetStore } from '../cross-asset/crossAssetStore'
import type { createBinanceXauLive } from '../macro-market/binanceXauLive'
import type { createMacroMarketRuntime } from '../macro-market/macroMarketRuntime'
import type { createMacroMarketStore } from '../macro-market/macroMarketStore'
import {
  coingeckoGlobalSeriesStoragePolicy, createCoingeckoGlobalSeriesStore,
  type CoingeckoGlobalSeriesStore
} from '../store/coingeckoGlobalSeriesStore'

/**
 * 统一 `configureMarketWatchRuntime(ports)` 建好的跨资产运行期句柄的晚绑定访问口。
 *
 * 产品 bootstrap 仍需把跨资产租约动作交给 agent 写工具、把 BTC 日收盘读口交给情绪卡；
 * 这些句柄由能力自己创建与释放，产品不再自建第二套 store/runtime。访问口按调用时现取，
 * 能力未配置时各动作 fail-closed（`unavailable` / `unknown` / `undefined`），不抛也不假装有数据。
 */
export type MarketWatchCrossAssetOps = Readonly<{
  acquire: () => Promise<Readonly<Record<string, unknown>>>
  renew: (leaseId: string) => Promise<Readonly<Record<string, unknown>>>
  release: (leaseId: string) => Promise<Readonly<Record<string, unknown>>>
  refresh: (leaseId: string) => Promise<Readonly<Record<string, unknown>>>
  testInterface: () => Promise<Readonly<Record<string, unknown>>>
  cancelInterfaceTest: () => Promise<Readonly<Record<string, unknown>>>
  readConfiguration: () => Promise<
    | Readonly<{ state: 'configured' | 'default'; enabled: boolean }>
    | Readonly<{ state: 'unknown' }>
  >
  readLeaseState: () => Promise<'none' | 'active' | 'expired' | 'unknown'>
}>

/** 本能力自建的宏观行情 store / 采集 runtime / 金价实时流（产品过渡期共用同一份实例）。 */
export type MarketWatchMacroMarketAccess = Readonly<{
  store: ReturnType<typeof createMacroMarketStore>
  runtime: ReturnType<typeof createMacroMarketRuntime>
  live: ReturnType<typeof createBinanceXauLive>
}>

type RuntimeHandle = Readonly<{
  /** 当前前端产品 id：configure 时由平台统一端口注入，拒绝通知的 settingsDrawer 落点靠它。 */
  productId: string
  /** 本能力数据库目录（CoinGecko 全球序列等自有库按需在这里打开）。 */
  dataDir?: string
  runtime?: ReturnType<typeof createCrossAssetRuntime>
  configuration: ReturnType<typeof createCrossAssetSourceConfiguration>
  store?: ReturnType<typeof createCrossAssetStore>
  macroMarket?: MarketWatchMacroMarketAccess
}>

let current: RuntimeHandle | undefined
let coingeckoGlobalSeries: CoingeckoGlobalSeriesStore | undefined

/** 由 `configureMarketWatchRuntime` 登记；传 `undefined` 清空。换一次运行期就关掉旧序列库句柄。 */
export function configureMarketWatchRuntimeAccess(next: RuntimeHandle | undefined): void {
  if (next !== current && coingeckoGlobalSeries !== undefined) {
    try { coingeckoGlobalSeries.close() } catch { /* 旧句柄关不掉不影响新运行期 */ }
    coingeckoGlobalSeries = undefined
  }
  current = next
}

/**
 * CoinGecko 全球读数序列库（行情带总市值 / 市占率）：按当前运行期目录懒打开一次。
 * 未配置或库打不开时返回 undefined，由读口/写手按 not-wired / store-unavailable 表达。
 */
export function marketWatchCoingeckoGlobalSeriesStore(): CoingeckoGlobalSeriesStore | undefined {
  const dataDir = current?.dataDir
  if (dataDir === undefined) return undefined
  if (coingeckoGlobalSeries !== undefined) return coingeckoGlobalSeries
  try {
    coingeckoGlobalSeries = createCoingeckoGlobalSeriesStore(join(dataDir, coingeckoGlobalSeriesStoragePolicy.fileName))
  } catch {
    return undefined
  }
  return coingeckoGlobalSeries
}

/** 宏观行情运行期访问口：产品过渡期共享能力建好的那一份，未配置时返回 undefined。 */
export function marketWatchMacroMarket(): MarketWatchMacroMarketAccess | undefined {
  return current?.macroMarket
}

/**
 * 跨资产 store 的只读访问口（纳指价格级序列读口用）：只拿库，不碰租约 / 网络。
 * 未配置或跨资产存储没建起来时返回 undefined，由调用方按 not-wired / storage-unavailable 表达。
 */
export function marketWatchCrossAssetStore(): NonNullable<RuntimeHandle['store']> | undefined {
  return current?.store
}

/** 统一 configure 注入的前端产品 id；未配置时 undefined（调用方必须 fail-closed，不猜旧产品名）。 */
export function marketWatchConfiguredProductId(): string | undefined {
  return current?.productId
}

/** 跨资产租约动作（agent 写工具用）：调用时现取当前运行期，未配置按 unavailable 处理。 */
export function marketWatchCrossAssetOps(): MarketWatchCrossAssetOps {
  const runtime = () => current?.runtime
  return Object.freeze({
    acquire: async () => (await runtime()?.acquire()) ?? { state: 'unavailable' },
    renew: async (leaseId: string) => (await runtime()?.renew(leaseId)) ?? { state: 'unavailable' },
    release: async (leaseId: string) => (await runtime()?.release(leaseId)) ?? { state: 'unavailable' },
    refresh: async (leaseId: string) => (await runtime()?.refresh(leaseId)) ?? { state: 'unavailable' },
    testInterface: async () => (await runtime()?.testInterface()) ?? { state: 'unavailable' },
    cancelInterfaceTest: async () => (await runtime()?.cancelInterfaceTest()) ?? { state: 'unavailable' },
    readConfiguration: async () => {
      const configuration = current?.configuration
      return configuration === undefined ? { state: 'unknown' as const } : configuration.read()
    },
    readLeaseState: async () => (await runtime()?.leaseState()) ?? 'unknown'
  })
}

/** 某一天（UTC）的 BTC 收盘读口（情绪卡用）：读能力自建的跨资产 store，读不到返回 undefined。 */
export function readMarketWatchBtcDayClose(
  day: string,
  asOfMs: number
): Readonly<{ value: number; observedAt: string }> | undefined {
  const store = current?.store
  if (store === undefined) return undefined
  const close = closeAtUtcDay(store, { symbol: 'BTCUSDT', day, asOfMs })
  return close === undefined ? undefined : { value: close.value, observedAt: close.observedAt }
}
