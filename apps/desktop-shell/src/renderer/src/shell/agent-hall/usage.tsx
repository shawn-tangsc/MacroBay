/**
 * 壳层殿的用量显示（迁自产品殿的用量模块）：拿不到就不画（不写 0、不写「未知」）；
 * 行尾只放输入＋输出之和，缺一个就不给；数字格式只此一处。
 */
import type { ReactElement } from 'react'

import type { WorkLogTokens } from '@platform/agent-hall/read/workLogShapes'

import type { HallCopy } from './text'
import { fillHallParams } from './text'

export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return ''
  const rounded = Math.round(value)
  if (rounded < 1000) return String(rounded)
  const units = ['k', 'M', 'B'] as const
  let unitIndex = 0
  let scaled = value / 1000
  while (unitIndex < units.length - 1 && Number(scaled.toFixed(2)) >= 1000) {
    scaled /= 1000
    unitIndex++
  }
  return `${scaled.toFixed(2)}${units[unitIndex]}`
}

export function tokenTotal(tokens: WorkLogTokens | undefined): number | undefined {
  if (tokens === undefined || tokens.input === undefined || tokens.output === undefined) return undefined
  return tokens.input + tokens.output
}

export function HallUsageLine(props: Readonly<{ tokens?: WorkLogTokens; copy: HallCopy }>): ReactElement | null {
  const total = tokenTotal(props.tokens)
  if (total === undefined) return null
  return (
    <span className="agent-hall__usage-line">
      {fillHallParams(props.copy.usageLine, { value: formatTokenCount(total) })}
    </span>
  )
}
