/** 产品旧路径转发壳（application 第四批）：RealMarketAPI 连接探针已迁入 `capabilities/market-watch/macro-market/realMarketApiConnectionProbe.ts`；到期随旧路径清理批删除。 */
export {
  isSafeRealMarketApiKey,
  probeRealMarketApiConnection,
  realMarketApiConnectionProbePolicy,
  realMarketApiProbeOutcome,
  realMarketApiProbeUrl,
  type RealMarketApiProbeDeps
} from '@capabilities/market-watch'
