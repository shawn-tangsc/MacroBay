import { redactText } from '@platform/secrets/redaction/redactText'

import type { AnalysisIoRow } from '@platform/ai/analysis-run/store/ioStore'

/**
 * 「看模型原始输出」的读口（用户 2026-11-30）。
 *
 * 三条规定：
 * 1. **只给回答，不给提示词**。提示词里有冻结证据的全文，读者要看的是「模型回了什么」。
 * 2. **先脱敏再出门**：模型可能把凭据原样回显，原文一律过平台那一份凭据表，命中的换成 `[REDACTED]`。
 * 3. **「没留下」与「读不出」是两种状态**：`absent`（这次调用没有回答）/ `corrupt`（归档坏了）/
 *    `withheld`（内容被扣下）各自出门，界面才能分别说清，不合成一句「没有」。
 *
 * 每条回答都有长度上限：一次回答几万字时，把整段塞进抽屉会把界面卡住，而读者要看的是开头那段
 * JSON 有没有写对。截断是事实（`truncated`），界面要说出来，不能当成完整的给。
 */
export const analysisRawOutputPolicy = Object.freeze({
  /** 单条回答最多给多少字符；多出来的截掉并标记。 */
  maximumTextLength: 4_000
})

export type AnalysisRawOutputState = 'available' | 'corrupt' | 'withheld' | 'absent'

export type AnalysisRawOutputCall = Readonly<{
  callIndex: number
  callKind: string
  outputStatus: string
  state: AnalysisRawOutputState
  text: string | null
  redacted: boolean
  truncated: boolean
}>

export type AnalysisRawOutputView = Readonly<{
  calls: readonly AnalysisRawOutputCall[]
  totalCalls: number
}>

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

export function readAnalysisRunRawOutput(rows: readonly AnalysisIoRow[]): AnalysisRawOutputView {
  const calls = rows.map(row => {
    const output = row.output
    const state: AnalysisRawOutputState = output.state === 'read' ? 'available'
      : output.state === 'corrupt' ? 'corrupt'
        : output.state === 'withheld' ? 'withheld' : 'absent'
    if (state !== 'available' || output.state !== 'read') {
      return Object.freeze({
        callIndex: row.callIndex, callKind: row.callKind, outputStatus: row.outputStatus,
        state, text: null, redacted: false, truncated: false
      })
    }
    const redacted = redactText(textOf(output.value))
    const truncated = redacted.text.length > analysisRawOutputPolicy.maximumTextLength
    return Object.freeze({
      callIndex: row.callIndex,
      callKind: row.callKind,
      outputStatus: row.outputStatus,
      state,
      text: truncated ? redacted.text.slice(0, analysisRawOutputPolicy.maximumTextLength) : redacted.text,
      redacted: redacted.redacted,
      truncated
    })
  })
  return Object.freeze({ calls: Object.freeze(calls), totalCalls: calls.length })
}
