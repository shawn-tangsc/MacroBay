/**
 * 搬迁转发壳（W1 `derivatives`）：契约本体在 `capabilities/derivatives/contracts/footprintDensity.ts`。
 *
 * 产品消费者这一轮一行不改；C8 删旧时删本文件。到期条件登记在 `capabilities/derivatives/README.md`。
 */
export {
  coversWindow,
  footprintDensityPolicy,
  footprintUnavailable,
  isFootprintBands,
  isFootprintPriceBand
} from '@capabilities/derivatives'
export type { FootprintAsset, FootprintDensityResult, FootprintPriceBand } from '@capabilities/derivatives'
