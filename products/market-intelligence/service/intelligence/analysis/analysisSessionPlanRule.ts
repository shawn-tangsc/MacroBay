/**
 * 定时盘口的「两段动作」判据（用户 2026-12-06：避免做什么／建议做什么必须有）。
 *
 * 结构化字段，不靠句子或词表判断：`sessionPlan.avoid` 与 `.suggested` 都非空才算交代了。
 * 独立成文件只是体积原因（校验器已到 500 行硬线）。
 */
const SESSION_OPEN_TRIGGER_KEYS = new Set(['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open'])

export function isSessionOpenTrigger(triggerKey: string | undefined): boolean {
  return triggerKey !== undefined && SESSION_OPEN_TRIGGER_KEYS.has(triggerKey)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isSessionPlanBlock(value: unknown): value is { avoid: string; suggested: string } {
  if (!isRecord(value)) return false
  return typeof value.avoid === 'string' && value.avoid.trim().length > 0
    && typeof value.suggested === 'string' && value.suggested.trim().length > 0
}

/**
 * 返回**要用的形状缺陷名**（`shape:sessionPlan`），没问题就 `undefined`。
 *
 * - 盘口档：必须写、两段都要有内容；
 * - 别的档：不写是正常（不是每个模块都给动作），写了但不完整才算错。
 */
export function sessionPlanDefect(record: Record<string, unknown>, triggerKey: string | undefined): `shape:${string}` | undefined {
  if (isSessionOpenTrigger(triggerKey)) return isSessionPlanBlock(record.sessionPlan) ? undefined : 'shape:sessionPlan'
  // 没要求（盘口走两轮，或别的档）：不写是正常；写了但不完整才算错。
  return record.sessionPlan === undefined || isSessionPlanBlock(record.sessionPlan) ? undefined : 'shape:sessionPlan'
}
