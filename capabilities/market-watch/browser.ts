/**
 * market-watch 的**浏览器安全纯值入口**：渲染层与主进程都可用的纯契约（不含 `node:*`、不含 store/采集器）。
 *
 * 产品侧旧契约路径（`contracts/crossAssetObservationContracts.ts`、`contracts/marketDivergence.ts`、
 * `contracts/macro/macroMarketSnapshotContracts.ts` 等）现在是转发壳，只指向这里；
 * 运行时入口 `index.ts` 只给主进程/服务。
 */
export * from './contracts/crossAssetObservationContracts'
export * from './contracts/crossAssetSnapshotValidation'
export * from './contracts/marketDivergence'
export * from './contracts/macroMarketSnapshotContracts'
export * from './contracts/dashboardFeedStatusContracts'
