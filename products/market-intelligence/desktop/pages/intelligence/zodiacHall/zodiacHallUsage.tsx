import type { ReactElement } from 'react'

import type { WorkLogTokens } from '../../../../service/intelligence/store/workLogReader'

/**
 * 殿上的用量（用户 2026-12-12）：列表行尾一个轻数字、详情四行明细。
 *
 * 三条规矩：
 * 1. **拿不到就不画**：字段缺席时行尾与详情都不出现——不写 0、不写「未知」（缺什么用字段表达）；
 * 2. 行尾只放「这次花了多少」＝输入＋输出之和；两者缺一就不给这个数（半个和会读成少花）；
 * 3. 数字格式只此一处：<1000 整数、≥1000 用 `k` 保留一位小数。
 */
export const HALL_USAGE_KEYS = {
  line: 'pages.intelligence.portal.dashboard.workLog.hall.usageLine',
  input: 'pages.intelligence.portal.dashboard.workLog.hall.usageInput',
  output: 'pages.intelligence.portal.dashboard.workLog.hall.usageOutput',
  calls: 'pages.intelligence.portal.dashboard.workLog.hall.usageCalls',
  cached: 'pages.intelligence.portal.dashboard.workLog.hall.usageCached',
  tokensValue: 'pages.intelligence.portal.dashboard.workLog.hall.usageTokens',
  callsValue: 'pages.intelligence.portal.dashboard.workLog.hall.usageCallCount'
} as const

export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return ''
  return value < 1000 ? String(Math.round(value)) : `${(value / 1000).toFixed(1)}k`
}

/** 行尾那个数：输入＋输出。缺一个就返回 undefined——宁可不显示，不给半个和。 */
export function tokenTotal(tokens: WorkLogTokens | undefined): number | undefined {
  if (tokens === undefined || tokens.input === undefined || tokens.output === undefined) return undefined
  return tokens.input + tokens.output
}

type Resolve = (key: string, params?: Record<string, string | number>) => string

export function HallUsageLine(props: Readonly<{ tokens?: WorkLogTokens; resolveText: Resolve }>): ReactElement | null {
  const total = tokenTotal(props.tokens)
  if (total === undefined) return null
  return (
    <span className="zodiac-hall__usage-line">
      {props.resolveText(HALL_USAGE_KEYS.line, { value: formatTokenCount(total) })}
    </span>
  )
}
