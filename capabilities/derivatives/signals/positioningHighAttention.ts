import type { ModuleSignal } from '@capabilities/shared-contracts'

import type { PositioningTriggerHit } from '../analysis/positioningTriggerEvaluation'

/**
 * 真实危险度「必达 / 高关注」档（用户 2026-12-27 11:05）：
 * 这一档不受状态签名闸门压、不受 1h 冷却拦——只要每次 15 分钟重算仍成立就每次都发。
 * 一般持续状态才走签名去重。
 * - 强平带：距最近强平带 <=0.05% 且 带厚占当轮清算档 >=30%；退出要距带 >0.35% 或 带厚 <20%；
 * - 结算前预估费率、多头/空头拥挤、新多/新空：各自规则强档 high；
 * - 确认规则 oi-flush、funding-sign-flip：各自强档 high（severity）；
 * - 短空回补、背离、跨档不是「必达」：继续走签名/跨档去重（它们不是最危险档）。
 */
export const positioningHighAttentionPolicy = Object.freeze({
  liqBandNear: Object.freeze({
    /** 距最近强平带 ≤0.05%（AND 门槛，用户 2026-12-27 定）。 */
    distancePct: 0.05,
    /** 带厚占当轮清算档 ≥30%（AND 门槛）。 */
    thicknessSharePct: 30,
    /** 滞回退出：距带 >0.35% 或 带厚 <20%。 */
    exitDistancePct: 0.35,
    exitThicknessSharePct: 20
  })
})

/** 非必达强平带：只在进入/离开 ≤1.5% 距离档时发；同一资产最短 12h（回放 8h 仍 7.5 条/天）。 */
export const positioningLiquidationGeneralPolicy = Object.freeze({
  nearDistancePct: 1.5,
  minimumIntervalMs: 12 * 60 * 60 * 1_000
})

export function isPositioningHighAttentionHit(hit: PositioningTriggerHit): boolean {
  switch (hit.triggerType) {
    case 'liq-band-near': {
      const distance = hit.values.distancePct
      const thickness = hit.values.thicknessShare
      return distance !== undefined && Number.isFinite(distance) && Math.abs(distance) <= positioningHighAttentionPolicy.liqBandNear.distancePct
        && thickness !== undefined && Number.isFinite(thickness) && thickness >= positioningHighAttentionPolicy.liqBandNear.thicknessSharePct
    }
    case 'funding-pre-settlement':
    case 'crowd-buildup':
    case 'new-long':
    case 'new-short':
      return hit.strength === 'high'
    default:
      return false
  }
}

/** 必达档退出（更宽）门槛：强平带距带 >0.35% 或 带厚 <20%；其它规则只有规则不再命中/信号消失时才退出。 */
export function isPositioningHighAttentionExitHit(hit: PositioningTriggerHit): boolean {
  if (hit.triggerType !== 'liq-band-near') return false
  const distance = hit.values.distancePct
  const thickness = hit.values.thicknessShare
  if (distance === undefined || !Number.isFinite(distance) || thickness === undefined || !Number.isFinite(thickness)) return false
  const policy = positioningHighAttentionPolicy.liqBandNear
  return Math.abs(distance) > policy.exitDistancePct || thickness < policy.exitThicknessSharePct
}

export function isPositioningHighAttentionSignal(signal: ModuleSignal): boolean {
  if (signal.ruleId === 'oi-liquidation-proxy' || signal.ruleId === 'oi-short-liquidation-proxy'
    || signal.ruleId === 'funding-sign-flip') {
    return signal.severity === 'high'
  }
  return false
}
