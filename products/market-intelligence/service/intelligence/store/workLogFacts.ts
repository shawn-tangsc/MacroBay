/**
 * 规则名表留在产品（`marketStateRuleNames` 是信号侧文案），通用层只收 `ruleNameOf` 参数。
 * 这里绑一次，产品调用方签名不变。
 */
import {
  WORK_LOG_OBJECT_UNAVAILABLE,
  WORK_LOG_SUMMARY_UNAVAILABLE,
  workLogObjectOf as objectOf,
  workLogSummaryOf as summaryOf
} from '@platform/agent-hall/read/workLogFacts'

import { marketStateRuleNames } from '@capabilities/market-watch/browser'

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
