/**
 * 殿上「酉鸡 · 定时盘口」那一行的内容（Chief 2026-12-11）：对象 + 摘要。
 *
 * 对象（「16:00 开盘 · BTC/ETH」）由 `workLogFacts.workLogObjectOf` 从触发键推，一处定义；
 * 这里只回答摘要：**这一盘四段正文的前两段**——过去 8 小时怎么走、是谁在推。
 *
 * 三条边界：
 * 1. 只用这一跑自己的 `sessionNarrative`（成功那一行与摘要同一个事务写，读到的正是刚落的这份）；
 * 2. **不裁句、不改写**：模型写了什么就搬什么，两句就是两行（殿上那格本来就两行截断）；
 * 3. 两段都没有就写一句点名窗口的缺口，不拿「运行状态」冒充盘口读数，也不编。
 *
 * 摘要的字数与窗口口径在 skill 里（`agents/skills/session-open/SKILL.md`），代码只搬事实，
 * 不按措辞判对错。
 */

/** 两段正文都没读到时的缺口句：点名窗口（8 小时）与「这是缺口、不是市场没事」。 */
export const SESSION_OPEN_SUMMARY_MISSING = '这一盘的 8 小时读数与判断这次没有读到；本次只留运行记录。'

/** 盘口的三个触发键：只有这三条算「这一盘」。 */
const SESSION_OPEN_TRIGGER_KEYS: readonly string[] = ['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open']

export function isSessionOpenTrigger(triggerKey: string | null | undefined): boolean {
  return typeof triggerKey === 'string' && SESSION_OPEN_TRIGGER_KEYS.includes(triggerKey)
}

/** 一行的文本：不是非空字符串就当没有（模型偶尔给 null / 空白）。 */
function lineOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * 摘要 = 四段里的前两段，各一行。两段都没有就返回 `undefined`，由调用方换缺口句——
 * 不在这里写死「无数据」，那会把「读不到」说成「没有」。
 */
export function sessionOpenWorkLogSummary(narrative: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const previous = lineOf(narrative?.previous)
  const judgement = lineOf(narrative?.judgement)
  const lines = [previous, judgement].filter((line): line is string => line !== undefined)
  return lines.length === 0 ? undefined : lines.slice(0, 2).join('\n')
}
