/**
 * 停盘腿下的档位决定（用户 2026-12-13 拍板 B 案；架构师 2026-12-13 签翻档判据）：纯状态机，模型零参与。
 *
 * 行业做法：周末没有新成交，判的是「周五那个档还成不成立」，不是「今天新开一档」。
 *
 * 签字版判据（照抄，不许实现自己拍）：
 * - 新档与旧档**相同** → `confirmed`（停盘腿的最后收盘把原档确认下来）；
 * - 新档与旧档**不同** → 数一数**支持新档的腿里有几条不是停盘的**：少于两条就 `held`
 *   （维持旧档，并标 `heldByClosedLegs`），否则 `flipped`；
 * - **没有旧档**（冷启动/首次运行）→ `flipped`：没有可确认的原档，谈不上「维持」。
 *
 * 为什么是「少于两条」而不是「有停盘腿就挡」：一条非停盘腿的孤证本来就撑不起换档；两条独立腿
 * 同向才是环境变了。这条把「外部腿静止」与「外部腿同向」分开，模型不参与判断。
 */
export type RegimeClosedLegDecision =
  | Readonly<{ decision: 'confirmed'; scenario: string }>
  | Readonly<{ decision: 'flipped'; scenario: string }>
  | Readonly<{ decision: 'held'; scenario: string; heldByClosedLegs?: readonly string[] }>

/** 支持新档至少需要几条**非停盘**的腿（架构师签字值：两条）。 */
export const MINIMUM_FRESH_LEGS_TO_FLIP = 2

export function decideRegimeUnderClosedLegs(input: Readonly<{
  /** 上一拍确认下来的档（没有就是 `undefined`）。 */
  previousScenario?: string
  /** 这一拍按读数算出来的档。 */
  currentScenario: string
  /** 这一拍支持新档的腿（腿名，如 `dxy` / `btc`）。 */
  supportingLegs: readonly string[]
  /** 这一拍哪几条腿是停盘的（腿名）。 */
  closedLegs: readonly string[]
}>): RegimeClosedLegDecision {
  const { previousScenario, currentScenario, supportingLegs, closedLegs } = input
  if (previousScenario === undefined) return { decision: 'flipped', scenario: currentScenario }
  if (previousScenario === currentScenario) return { decision: 'confirmed', scenario: previousScenario }
  const closed = new Set(closedLegs)
  const freshSupport = supportingLegs.filter(leg => !closed.has(leg))
  if (freshSupport.length < MINIMUM_FRESH_LEGS_TO_FLIP) {
    // 支撑不够：停盘腿只能确认、不能翻。`heldByClosedLegs` 只在真有停盘腿时才带，便于事后区分
    // 「被停盘挡住」与「本来就没两条腿支持」。
    return closedLegs.length === 0
      ? { decision: 'held', scenario: previousScenario }
      : { decision: 'held', scenario: previousScenario, heldByClosedLegs: Object.freeze([...closedLegs]) }
  }
  return { decision: 'flipped', scenario: currentScenario }
}
