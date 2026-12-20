/**
 * 搬迁转发壳（A4 `market-watch`）：正文在 `capabilities/market-watch/tools/crossAssetWriteHandlers.ts`。
 *
 * 产品 handlerRegistry 这一轮一行不改（由 Agent 框架收口）；旧路径清理批删本文件。
 */
export {
  handleConfigureCrossAssetInterface,
  type CrossAssetWriteHandlerDeps
} from '@capabilities/market-watch'
