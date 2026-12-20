/** 产品旧路径转发壳（application 第四批）：FRED 利率探针已迁入 `capabilities/macro-research/application/fredRatesConnectionProbe.ts`；到期随旧路径清理批删除。 */
export {
  fredRatesConnectionProbePolicy,
  fredRatesProbeOutcome,
  fredRatesProbeUrl,
  isSafeFredRatesApiKey,
  probeFredRatesConnection,
  type FredRatesProbeDeps
} from '@capabilities/macro-research'
