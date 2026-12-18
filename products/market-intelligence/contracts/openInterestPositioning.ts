/**
 * 搬迁转发壳（W1 `derivatives`）：契约本体在 `capabilities/derivatives/contracts/openInterestPositioning.ts`。
 *
 * 产品消费者这一轮一行不改；C8 删旧时删本文件。
 */
export {
  detectLiquidationHints,
  liquidationHintPolicy,
  positioningPolicy,
  positioningStateIds,
  resolvePositioningState
} from '@capabilities/derivatives/browser'
export type {
  LiquidationDirection,
  LiquidationHint,
  LiquidationHintsResult,
  PositioningBar,
  PositioningInput,
  PositioningState
} from '@capabilities/derivatives/browser'
