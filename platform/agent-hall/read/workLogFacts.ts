/**
 * 殿上那一行显示的**对象**与**摘要**（通用层版本）。
 *
 * 两条规矩照做（Chief 2026-12-11）：不许写空 `{}`；一条记录一个对象，只从这一行自己的触发键与状态推。
 *
 * 与产品版的唯一差别：「规则 id → 规则名」不再由通用层 import 产品信号表，而是**参数传入**
 * （`ruleNameOf`）。谁写的规则谁认识自己的名字，通用层只负责拼「对象 + 状态」这一句。
 */

/** 对象拿不到时的固定说法（读者能看懂，也便于守卫断言「不是空 {}」）。 */
export const WORK_LOG_OBJECT_UNAVAILABLE = '对象未提供'

/** 摘要拿不到时的固定说法。 */
export const WORK_LOG_SUMMARY_UNAVAILABLE = '本次无内容'

/** 时段 → 钟点：只有这三档（与场次表一处定义，这里不另写时间表）。 */
const SESSION_SLOT_CLOCK: Readonly<Record<string, string>> = Object.freeze({
  asia: '08:00',
  europe: '16:00',
  us: '00:00'
})

export type WorkLogRuleNameOf = (ruleId: string) => string | undefined

/**
 * 这一行的「对象」：读者在殿上一眼看出「这是哪一件」。
 *
 * - 盘口：`schedule.<slot>.open` → 「16:00 开盘 · BTC/ETH」；
 * - 规则：`signal.<module>.<ruleId>` → 由调用方给的 `ruleNameOf` 翻成人话；翻不出就是 undefined。
 */
export function workLogObjectOf(
  triggerKey: string | null | undefined,
  ruleNameOf?: WorkLogRuleNameOf
): string | undefined {
  if (typeof triggerKey !== 'string') return undefined
  const parts = triggerKey.split('.')
  if (parts.length !== 3) return undefined
  if (parts[0] === 'schedule' && parts[2] === 'open') {
    const clock = SESSION_SLOT_CLOCK[parts[1]!]
    return clock === undefined ? undefined : `${clock} 开盘 · BTC/ETH`
  }
  if (parts[0] !== 'signal') return undefined
  const name = ruleNameOf?.(parts[2]!)
  return name === undefined || name.trim() === '' ? undefined : name
}

/**
 * 这一行的**读者摘要**：只有「发生了什么」才算摘要。
 * 运行状态一律不进这一格（表里已有 status 与失败码）；拿不到就 `undefined`，空着比写假信息好。
 */
export function workLogSummaryOf(
  input: Readonly<{
    eventKind: 'ai-action' | 'rule-trigger' | 'work'
    status: string
    triggerKey?: string | null
    reasonCode?: string | null
    failureCode?: string | null
  }>,
  ruleNameOf?: WorkLogRuleNameOf
): string | undefined {
  // 只有规则触发才有「规则命中」摘要；统一 work 与旧的 ai-action 一样不写。
  if (input.eventKind !== 'rule-trigger') return undefined
  const object = workLogObjectOf(input.triggerKey, ruleNameOf)
  if (object === undefined) return undefined
  const parts = [`状态 ${input.status}`]
  if (input.reasonCode !== undefined && input.reasonCode !== null && input.reasonCode !== '') parts.push(`原因 ${input.reasonCode}`)
  if (input.failureCode !== undefined && input.failureCode !== null && input.failureCode !== '') parts.push(`失败码 ${input.failureCode}`)
  return `规则命中：${object}；${parts.join(' · ')}`
}
