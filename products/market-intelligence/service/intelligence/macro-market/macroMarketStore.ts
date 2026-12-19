/**
 * 搬迁转发壳（W2 `market-watch` 第③层）：正文在 `capabilities/market-watch/macro-market/macroMarketStore.ts`。
 *
 * 产品侧旧消费方（行情半采集/读口、辰龙线的 macro-rates / treasuryTgaHistory /
 * macroMarketMetricWindowSink 等）这一轮一行不改；C8 删旧时删本文件。
 */
export * from '@capabilities/market-watch'
