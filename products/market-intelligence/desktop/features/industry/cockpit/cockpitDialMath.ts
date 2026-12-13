import { cockpitCardPolicy } from './cockpitCardPolicy'

/**
 * 三只表的**角度与量程**（2026-12-11 从 `cockpitCardData.ts` 抽出：那个文件加这轮两个函数就越过 500 行）。
 *
 * 只有纯函数：百分比 → 角度、名义额 → 角度、中表量程、中表某一侧的针角。
 * 卡面与抽屉放大版都从这里取，谁也不许再写一份映射。
 */

/** 百分比 → 角度：`±range` 映射到 `±sweep`（默认 90°，即 180° 面）。 */
export function percentAngle(percent: number | undefined, range: number, sweep = 90): number | null {
  if (percent === undefined || !Number.isFinite(percent) || !(range > 0)) return null
  return Math.max(-sweep, Math.min(sweep, (percent / range) * sweep))
}

/** 名义额在近 7 日区间里的位置 → 右表角度：最小 −90°、最大 +90°。 */
export function levelAngle(value: number | undefined, levels: readonly number[]): number | null {
  if (value === undefined || !Number.isFinite(value) || levels.length < 2) return null
  const low = Math.min(...levels)
  const high = Math.max(...levels)
  if (!(high > low)) return null
  return ((value - low) / (high - low)) * 180 - 90
}

/**
 * 中表量程（2026-12-10）：取两侧距离绝对值的最大值，向上取整到整数档，最小 ±2%、最大 ±20%。
 *
 * 用户看 −2.49% / +1.94% 时说「多头绝对安全、空头绝对危险」——因为旧量程写死 ±2%，
 * −2.49% 超出后被钳在端点。量程跟着数据走，针才落在弧内、方向才读得对；
 * 真的超过 20% 属于异常（清算档位离现价太远），仍按 20% 封顶并钳在端点。
 */
export function cockpitRiskRange(downPct: number | undefined, upPct: number | undefined): number {
  const peak = Math.max(Math.abs(downPct ?? 0), Math.abs(upPct ?? 0))
  if (!Number.isFinite(peak) || peak <= cockpitCardPolicy.riskRangePct) return cockpitCardPolicy.riskRangePct
  return Math.min(20, Math.ceil(peak))
}

/**
 * 中表某一侧的针角（2026-12-11 修正方向）。
 *
 * 表盘两半各自 135°：**距离 0（现价贴着清算带）落在该侧的红色端点**，距离越大越靠回中间（0° 附近）。
 * 旧写法把 0 放在正上方、量程放在端点，正好反了：0.46% 这种最危险的情况看起来像「停在中间很安全」，
 * 4.37% 这种相对安全的反而被甩进红色端点——用户两次说「多头绝对安全、空头绝对危险」都是这一条。
 *
 * `value` 传带符号的数：负数＝下方（打多头）那一侧，正数＝上方（打空头）那一侧。
 */
export function riskSideAngle(value: number, range: number): number {
  if (!Number.isFinite(value) || !(range > 0)) return 0
  const ratio = Math.max(0, Math.min(1, Math.abs(value) / range))
  return value < 0 ? -135 + ratio * 135 : 135 - ratio * 135
}

/**
 * 左表（持仓 24h 变化）量程：|变化| 向上取整到整数档，下限 ±1.5（美术层刻度就是这个档）。
 * 超过 10% 属异常行情，按 10% 封顶——针宁可停在端点，也不要一个 20% 的盘面。
 */
export function cockpitFlowRange(change24hPct: number | undefined): number {
  const floor = cockpitCardPolicy.flowRangeFloorPct
  const peak = Math.abs(change24hPct ?? 0)
  if (!Number.isFinite(peak) || peak <= floor) return floor
  // 向上取整到整数档（−2.22% → ±3%）：与中表同一条口径，档位少而稳。
  return Math.min(10, Math.ceil(peak))
}
