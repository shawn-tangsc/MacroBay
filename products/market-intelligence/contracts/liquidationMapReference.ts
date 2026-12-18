/**
 * 搬迁转发壳（W1 `derivatives`）：契约本体在 `capabilities/derivatives/contracts/liquidationMapReference.ts`。
 *
 * 产品消费者这一轮一行不改；C8 删旧时删本文件。
 */
export {
  isLiquidationMapLevel,
  isLiquidationMapLevels,
  isUsdNotionalUnit,
  liquidationMapReferencePolicy,
  liquidationMapReferenceUnavailable
} from '@capabilities/derivatives'
export type { LiquidationMapLevel, LiquidationMapReferenceResult } from '@capabilities/derivatives'
