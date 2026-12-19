/**
 * 搬迁转发壳（W2 `market-watch` 第④层）：正文在 `capabilities/market-watch/cross-asset/crossAssetSnapshotQuery.ts`。
 *
 * 渲染层测试可达的纯读口，经 `@capabilities/market-watch/browser` 取（不把主入口的 node 依赖拉进测试/渲染闭包）。
 */
export * from '@capabilities/market-watch/browser'
