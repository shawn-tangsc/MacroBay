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

/**
 * 这一行的**读者摘要**：只有「发生了什么」才算摘要。
 *
 * 产品裁决（2026-12-11，架构师签）：`payload.summary` 有值就必须是读者能读的那一句；
 * **运行状态一律不进这一格**——表里已有 `status` 列与失败码，殿上用状态牌表达。
 * 「跑成没跑成」与「发生了什么」是两件事，不共用一个格子；拿不到摘要就**整个字段不写**
 * （`undefined`），空着比写假信息好。
 *
 * 目前只有规则触发那一行自带一句可读事实（「规则命中：X」）；分析运行那一行的摘要由
 * 各档自己的内容模块给（盘口走 `sessionOpenWorkLogContent`），给不出就不写。
 */
export function workLogSummaryOf(input: Readonly<{
  eventKind: 'ai-action' | 'rule-trigger'
  status: string
  triggerKey?: string | null
  reasonCode?: string | null
  failureCode?: string | null
}>): string | undefined {
  if (input.eventKind === 'ai-action') return undefined
  const object = workLogObjectOf(input.triggerKey)
  if (object === undefined) return undefined
  const parts = [`状态 ${input.status}`]
  if (input.reasonCode !== undefined && input.reasonCode !== null && input.reasonCode !== '') parts.push(`原因 ${input.reasonCode}`)
  if (input.failureCode !== undefined && input.failureCode !== null && input.failureCode !== '') parts.push(`失败码 ${input.failureCode}`)
  return `规则命中：${object}；${parts.join(' · ')}`
}
