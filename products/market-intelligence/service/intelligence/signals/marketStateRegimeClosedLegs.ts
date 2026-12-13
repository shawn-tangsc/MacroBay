/**
 * 停盘腿下的档位决定（用户 2026-12-13 拍板 B 案「按行业标准」）：纯状态机，模型零参与。
 *
 * 行业做法：周末没有新成交，判的是「周五那个档还成不成立」，不是「今天新开一档」。所以：
 *
 * 1. **没有上一档**（第一次判、或上一档已经丢）：照常给出这一档——没有可比的原档，谈不上确认；
 * 2. **与上一档相同** → `confirmed`：停盘腿的最后收盘值把原档确认下来，这正是它该干的事；
 * 3. **与上一档不同、且本拍有停盘腿** → `held`：外部腿静止不等于同向，**不许**凭停盘腿翻档，
 *    维持原档并把「被哪几条腿挡住」记下来（将来加一句读者文案时不用改判据）；
 * 4. **与上一档不同、且没有停盘腿** → `flipped`：正常翻档。
 */
export type RegimeClosedLegDecision =
  | Readonly<{ decision: 'confirmed'; scenario: string }>
  | Readonly<{ decision: 'flipped'; scenario: string }>
  | Readonly<{ decision: 'held'; scenario: string; blockedBy: readonly string[] }>

export function decideRegimeUnderClosedLegs(input: Readonly<{
  /** 上一拍确认下来的档（没有就是 `undefined`）。 */
  previousScenario?: string
  /** 这一拍按读数算出来的档。 */
  currentScenario: string
  /** 这一拍哪几条腿是休市的（腿名，如 `dxy` / `gold`）。 */
  closedLegs: readonly string[]
}>): RegimeClosedLegDecision {
  const { previousScenario, currentScenario, closedLegs } = input
  if (previousScenario === undefined) return { decision: 'flipped', scenario: currentScenario }
  if (previousScenario === currentScenario) return { decision: 'confirmed', scenario: previousScenario }
  if (closedLegs.length > 0) {
    // 停盘腿只能确认、不能翻：这一档翻不过去，维持原档并记下是哪几条腿挡住的。
    return { decision: 'held', scenario: previousScenario, blockedBy: Object.freeze([...closedLegs]) }
  }
  return { decision: 'flipped', scenario: currentScenario }
}
