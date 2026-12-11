import { marketStateRuleNames } from '../signals/marketStateRuleNames'

/**
 * 殿上那一行显示的**对象**与**摘要**（Chief 2026-12-11：`title_params_json` / `payload_json`
 * 不能是空 `{}`，否则列表只能显示「AI 动作 / 规则触发」这种裸类型，管理者看不出发生了什么）。
 *
 * 两条规矩照做：
 * 1. **不许写空 `{}`**：对象拿不到就写「对象未提供」，摘要必须有一句真话或明确「本次无内容」；
 * 2. **一条记录一个对象**：这里只从**这一行自己的**触发键与状态推导，不把一批写成一条。
 *
 * 归属：写点层是十二生肖共用的，所以这里只做「能从既有数据推出来的部分」——市场状态的规则名
 * 直接读我这条线的 `marketStateRuleNames`（一处定义，不另抄）；推不出对象的模块写「对象未提供」，
 * 由各自那条线在自己那侧补结构化字段，不在这里替他们编。
 */

/** 对象拿不到时的固定说法（读者能看懂，也便于守卫断言「不是空 {}」）。 */
export const WORK_LOG_OBJECT_UNAVAILABLE = '对象未提供'

/** 摘要拿不到时的固定说法。 */
export const WORK_LOG_SUMMARY_UNAVAILABLE = '本次无内容'

/** `signal.market-state.range-break-btc` → 「BTC 突破近三日区间」；别的模块推不出就是 undefined。 */
/**
 * 这一行的「对象」：读者在殿上一眼看出「这是哪一件」。
 *
 * 盘口（2026-12-11 用户要求）：`schedule.<slot>.open` → 「16:00 开盘 · BTC/ETH」。
 * 时段到钟点的对应只有一处（`analysisSessionSlots` 的那三条），这里从触发键取，不另写时间表。
 */
const SESSION_SLOT_CLOCK: Readonly<Record<string, string>> = Object.freeze({
  asia: '08:00',
  europe: '16:00',
  us: '00:00'
})

export function workLogObjectOf(triggerKey: string | null | undefined): string | undefined {
  if (typeof triggerKey !== 'string') return undefined
  const parts = triggerKey.split('.')
  if (parts.length !== 3) return undefined
  if (parts[0] === 'schedule' && parts[2] === 'open') {
    const clock = SESSION_SLOT_CLOCK[parts[1]!]
    return clock === undefined ? undefined : `${clock} 开盘 · BTC/ETH`
  }
  if (parts[0] !== 'signal' || parts[1] !== 'market-state') return undefined
  const name = marketStateRuleNames[parts[2]!]
  return name === undefined ? undefined : name.zh
}

/** 这一行到底是什么事：一行到两行的摘要。只搬运既有事实，不猜。 */
export function workLogSummaryOf(input: Readonly<{
  eventKind: 'ai-action' | 'rule-trigger'
  status: string
  triggerKey?: string | null
  reasonCode?: string | null
  failureCode?: string | null
}>): string {
  const object = workLogObjectOf(input.triggerKey)
  // 对象拿不到就不写摘要（用户 2026-12-11：占位不许当内容，缺就是缺，由 payload.completeness 记）。
  if (object === undefined) return ''
  const first = input.eventKind === 'rule-trigger' ? `规则命中：${object}` : `运行状态：${object}`
  // 第二行把「状态 · 原因 · 失败码」串起来：截成两行时不能把失败码丢了（它是排障唯一线索）。
  const parts = [`状态 ${input.status}`]
  if (input.reasonCode !== undefined && input.reasonCode !== null && input.reasonCode !== '') parts.push(`原因 ${input.reasonCode}`)
  if (input.failureCode !== undefined && input.failureCode !== null && input.failureCode !== '') parts.push(`失败码 ${input.failureCode}`)
  // 摘要最多两行：超出的部分不再拼，避免读者在列表里读到一整段。
  return `${first}；${parts.join(' · ')}`
}
