import { afterEach, describe, expect, it } from 'vitest'

import { configureMarketWatchRuntime, marketWatchRuntimeConfigured } from '../analysis/marketStateSnapshot'
import { marketWatchCapabilityManifest } from '../capability.manifest'
import { marketWatchReadPorts } from '../public-query/marketWatchReadPorts'
import {
  configureMarketWatchRetentionStores,
  marketWatchRetentionStores
} from '../public-query/marketWatchRetentionPorts'
import {
  configureMarketWatchCrossAssetIpcState,
  marketWatchIpcConfiguredFor
} from './marketWatchIpcRuntime'

const AS_OF = '2026-12-21T00:00:00.000Z'

function configureWithIpc(): Map<string, (payload: unknown) => unknown | Promise<unknown>> {
  const handlers = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
  configureMarketWatchRuntime({
    productId: 'market-intelligence',
    now: () => AS_OF,
    newId: () => 'fixed-id',
    ipc: {
      register: (productId, method, handler) => {
        expect(productId).toBe('market-intelligence')
        handlers.set(method, handler)
      }
    },
    readPorts: { get: () => undefined }
  })
  return handlers
}

afterEach(() => {
  configureMarketWatchRuntime(undefined)
  configureMarketWatchCrossAssetIpcState(undefined)
  configureMarketWatchRetentionStores(undefined)
})

describe('market-watch IPC 自注册（统一 CapabilityRuntimePorts.ipc.register）', () => {
  it('configureMarketWatchRuntime 注册 manifest 声明的全部 11 条 IPC 通道', () => {
    const handlers = configureWithIpc()
    const declared = (marketWatchCapabilityManifest.ipc ?? []).map(entry => entry.channel).sort()
    expect(declared).toHaveLength(11)
    expect([...handlers.keys()].sort()).toEqual(declared)
    expect(marketWatchRuntimeConfigured()).toBe(true)
    expect(marketWatchIpcConfiguredFor('market-intelligence')).toBe(true)
  })

  it('cross-asset 的 handler 在运行时晚绑定：状态未登记时回 unavailable，不抛', async () => {
    const handlers = configureWithIpc()
    const getSourceConfiguration = handlers.get('intelligence.crossAsset.getSourceConfiguration')!
    await expect(Promise.resolve(getSourceConfiguration({}))).resolves.toMatchObject({ state: 'unavailable' })
  })

  it('cross-asset 的 getSourceConfiguration 在晚绑定配置后读到同一份配置', async () => {
    const handlers = configureWithIpc()
    const configuration = {
      read: async () => ({ state: 'configured' as const, enabled: true })
    }
    configureMarketWatchCrossAssetIpcState({
      configuration: configuration as never,
      now: () => Date.parse(AS_OF)
    })
    const handler = handlers.get('intelligence.crossAsset.getSourceConfiguration')!
    const result = await handler({}) as { state?: string }
    expect(result.state).not.toBe('unavailable')
  })

  it('宏观快照/看板状态/背离读口在能力读口未接线时各自 fail-closed', async () => {
    const handlers = configureWithIpc()
    await expect(Promise.resolve(handlers.get('intelligence.macro.marketSnapshot.query')!({}))).resolves.toEqual({ state: 'unavailable' })
    await expect(Promise.resolve(handlers.get('intelligence.macro.dashboardFeedStatus.query')!({}))).resolves.toEqual({ state: 'unavailable', reason: 'notes-unreadable' })
    const divergence = await handlers.get('intelligence.queryMarketDivergence')!({ unexpected: true }) as { state: string; reason?: string }
    expect(divergence).toMatchObject({ state: 'unavailable', reason: 'bad-payload' })
  })

  it('cleanup 后同一产品可重新注册；不重复注册同一产品', () => {
    const first = configureWithIpc()
    expect(first.size).toBe(11)
    // 同一产品再次 configure 不重复登记（真实注册表对重复 method 会抛错）。
    expect(() => configureWithIpc()).not.toThrow()
    configureMarketWatchRuntime(undefined)
    expect(marketWatchIpcConfiguredFor('market-intelligence')).toBe(false)
    const again = configureWithIpc()
    expect(again.size).toBe(11)
  })
})

describe('数据保留期读口（retentionStores）晚绑定目标', () => {
  const macroStore = { retention: () => ({ thinned: 0, deleted: 0 }), note: () => undefined }
  const crossAssetStore = { retention: () => ({ thinned: 0, deleted: 0 }), note: () => undefined }

  it('configure 时不求值；作业执行时调用 retentionStores() 取到当前 store', () => {
    expect(marketWatchReadPorts.retentionStores).toBeTypeOf('function')
    expect(marketWatchRetentionStores().skipReasons).toEqual({
      macro: 'store-unavailable',
      crossAsset: 'cross-asset-store-unavailable'
    })
    configureMarketWatchRetentionStores({ macroStore, crossAssetStore })
    expect(marketWatchReadPorts.retentionStores()).toEqual({
      macroStore,
      crossAssetStore,
      skipReasons: {}
    })
  })

  it('crossAssetStore 缺席时保留 cross-asset-store-unavailable 跳过语义，macro 照常给', () => {
    configureMarketWatchRetentionStores({ macroStore })
    expect(marketWatchReadPorts.retentionStores()).toEqual({
      macroStore,
      skipReasons: { crossAsset: 'cross-asset-store-unavailable' }
    })
  })
})
