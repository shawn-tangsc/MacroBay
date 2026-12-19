/**
 * 搬迁转发壳（A4 `market-watch`）：正文在 `capabilities/market-watch/signals/marketStateTickReading.ts`。
 *
 * 产品旧消费方这一轮一行不改；A9 删旧时删本文件。
 */
export {
  createMarketStateTickReader,
  readMarketStateTick,
  toMarketStateTickReading,
  type MarketStateLegClose,
  type MarketStateTickCloses,
  type MarketStateTickReadDeps,
  type MarketStateTickReaderDeps
} from '@capabilities/market-watch'
