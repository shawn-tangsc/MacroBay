/**
 * market-watch 的保留期目标读口（`retain-market-history` 作业晚取）。
 *
 * `data-sources` 是 common、configure 早于 market-watch，所以这里只暴露**晚绑定**的
 * store 目标：`wireCrossAsset` 建好（或接管）store 后登记，作业执行/启动时再调用
 * `marketWatchRetentionStores()` 取。`crossAssetStore` 打不开时返回
 * `skipReasons.crossAsset = 'cross-asset-store-unavailable'`，不把它当成「没有要保留的库」。
 */
export type MarketWatchRetentionTarget = Readonly<{
  retention: (cutoffs: any) => any
  note: (key: string, value: string) => void
}>

export type MarketWatchRetentionStores = Readonly<{
  macroStore?: MarketWatchRetentionTarget
  crossAssetStore?: MarketWatchRetentionTarget
  skipReasons: Readonly<Partial<Record<'macro' | 'crossAsset', string>>>
}>

export type MarketWatchRetentionStoreInput = Readonly<{
  macroStore?: MarketWatchRetentionTarget
  crossAssetStore?: MarketWatchRetentionTarget
}>

let configuredStores: MarketWatchRetentionStoreInput | undefined

/** 由 `wireCrossAsset` 在 store 建好后调用一次（晚绑定，不在 configure 时求值）。 */
export function configureMarketWatchRetentionStores(input: MarketWatchRetentionStoreInput | undefined): void {
  configuredStores = input === undefined
    ? undefined
    : Object.freeze({
      ...(input.macroStore === undefined ? {} : { macroStore: input.macroStore }),
      ...(input.crossAssetStore === undefined ? {} : { crossAssetStore: input.crossAssetStore })
    })
}

/** 作业执行/启动时调用：返回当前已登记的保留期目标与缺站跳过原因。 */
export function marketWatchRetentionStores(): MarketWatchRetentionStores {
  const macroStore = configuredStores?.macroStore
  const crossAssetStore = configuredStores?.crossAssetStore
  return Object.freeze({
    ...(macroStore === undefined ? {} : { macroStore }),
    ...(crossAssetStore === undefined ? {} : { crossAssetStore }),
    skipReasons: Object.freeze({
      ...(macroStore === undefined ? { macro: 'store-unavailable' } : {}),
      ...(crossAssetStore === undefined ? { crossAsset: 'cross-asset-store-unavailable' } : {})
    })
  })
}
