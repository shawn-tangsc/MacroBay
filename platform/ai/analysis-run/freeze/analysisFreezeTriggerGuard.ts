/**
 * 冻结载荷能不能带「按条触发指针」——通用闸，收成一个纯函数。
 *
 * 只有两条来路允许带 `triggeredItemId`：
 * 1. 手动按条解读：显式带该解读的 `analysisKind`；
 * 2. 重点舆情的模块信号：`moduleId` 命中登记值。
 *
 * 其它模块带 itemId 一律挡掉：那不是「以后都能带」，是**精确条件**。
 * 两个允许值由装配注入，平台不认识具体领域值。
 */
export type TriggerPointerGuardRules = Readonly<{
  /** 允许带指针的按条解读 analysisKind。 */
  analysisKind: string
  /** 允许带指针的模块 id。 */
  moduleId: string
}>

export type TriggerPointerInput = Readonly<{
  triggeredItemId?: string
  analysisKind?: string
  moduleId?: string
}>

export function createTriggerPointerGuard(
  rules: TriggerPointerGuardRules
): (input: TriggerPointerInput) => boolean {
  return (input) => {
    if (input.triggeredItemId === undefined) return true
    return input.analysisKind === rules.analysisKind || input.moduleId === rules.moduleId
  }
}
