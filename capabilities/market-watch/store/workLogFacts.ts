/**
 * 规则名表留在产品（`marketStateRuleNames` 是信号侧文案），通用层只收 `ruleNameOf` 参数。
 * 这里绑一次，产品调用方签名不变。
 *
 * 归属（P3，2026-12-20 定）：留产品装配面。判据：只绑定产品信号侧的规则名表，
 * 不写 SQL；事实投影实现与表都在平台。
 */
import {
  WORK_LOG_OBJECT_UNAVAILABLE,
  WORK_LOG_SUMMARY_UNAVAILABLE,
  workLogObjectOf as objectOf,
  workLogSummaryOf as summaryOf
} from '@platform/agent-hall/read/workLogFacts'

import { marketStateRuleNames } from '../signals/marketStateRuleNames'

export { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE }

const ruleNameOf = (ruleId: string): string | undefined => marketStateRuleNames[ruleId]?.zh

export function workLogObjectOf(triggerKey: string | null | undefined): string | undefined {
  return objectOf(triggerKey, ruleNameOf)
}

export function workLogSummaryOf(input: Readonly<{
  eventKind: 'ai-action' | 'rule-trigger' | 'work'
  status: string
  triggerKey?: string | null
  reasonCode?: string | null
  failureCode?: string | null
}>): string | undefined {
  return summaryOf(input, ruleNameOf)
}

/** W3 拒绝行（`refusalRecorded`）的规范入参：与写点同形，日期/编号不进内容推导。 */
export type MarketStateRefusalWorkLogContentInput = Readonly<{
  triggerKey: string | null | undefined
  errorCode?: string | null
  moduleId?: string | null
  refusalId?: string
  occurredAt?: string
}>

export type MarketStateRefusalWorkLogContent = Readonly<{
  titleParams: Readonly<Record<string, string>>
  payload?: Readonly<Record<string, unknown>>
}>

/**
 * W3 拒绝行（`refusalRecorded`）的市场状态对象与摘要：只认本线规则键，推不出对象就返回
 * `undefined`（由写点走通用推导），不替别人的拒绝编内容。
 */
export function marketStateRefusalWorkLogContent(
  input: MarketStateRefusalWorkLogContentInput
): MarketStateRefusalWorkLogContent | undefined {
  const triggerKey = typeof input.triggerKey === 'string' ? input.triggerKey.trim() : ''
  if (!triggerKey.startsWith('signal.market-state.')) return undefined
  if (input.moduleId !== undefined && input.moduleId !== null && input.moduleId !== 'market-state') return undefined
  const object = workLogObjectOf(triggerKey)
  if (object === undefined) return undefined
  const summary = workLogSummaryOf({
    eventKind: 'rule-trigger',
    status: 'refused',
    triggerKey,
    failureCode: input.errorCode ?? null
  })
  return Object.freeze({
    titleParams: Object.freeze({ object }),
    ...(summary === undefined ? {} : { payload: Object.freeze({ summary }) })
  })
}
