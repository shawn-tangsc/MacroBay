/**
 * 解读那条 part 会话里给读者看的**三句话**（2026-12-15）。
 *
 * 用户点开「丑牛 · 事件监听台」说「我没看到任何内容」：会话里只有一条「本任务结束」，
 * 模型在会话外跑、正文没进来——会话成了空壳。这三句把「开始做什么、结果是什么、
 * 失败为什么」写成读者能读的话。
 *
 * 三条边界：**不贴提示词**（会话是给读者看的）、**不写内部码**（码在解读行与殿行 detailRef）、
 * **缺就不写**（缺预期不是零）。
 */
import type { MacroCalendarRevision } from '../macroCalendarContracts'
import { readerPeriodLabelOf } from '../calendarPeriodLabel'

/** 会话里正文摘录的上限：一段话够读者判断「这篇讲了什么」，全文在日历详情。 */
export const interpretationPartExcerptMax = 200

/** 开工一句：这一趟在生成哪一场、拿到的三个数是什么。 */
export function interpretationStartNoteOf(
  revision: Pick<MacroCalendarRevision, 'eventNameKey' | 'periodKey' | 'actual' | 'consensus' | 'previous'>,
  readableName: (eventNameKey: string) => string
): string {
  const name = readableName(revision.eventNameKey)
  const period = readerPeriodLabelOf(revision.periodKey)
  const head = period === undefined ? name : `${name} · ${period} 期`
  const readings = [
    ...(revision.actual === undefined ? [] : [`实际 ${revision.actual.displayValue}`]),
    ...(revision.consensus === undefined ? [] : [`预期 ${revision.consensus.displayValue}`]),
    ...(revision.previous === undefined ? [] : [`前值 ${revision.previous.displayValue}`])
  ]
  return readings.length === 0
    ? `开始生成：${head}`
    : `开始生成：${head} · 读数：${readings.join(' / ')}`
}

/** 正文摘录：首段，最长 200 字；超了标一句「全文在日历详情」。 */
export function interpretationResultExcerptOf(text: string): Readonly<{ text: string; truncated: boolean }> {
  const trimmed = text.trim()
  const first = trimmed.split(/\n+/u)[0]?.trim() ?? ''
  const body = first === '' ? trimmed : first
  const chars = [...body]
  return chars.length <= interpretationPartExcerptMax
    ? Object.freeze({ text: body, truncated: false })
    : Object.freeze({ text: `${chars.slice(0, interpretationPartExcerptMax - 1).join('')}…`, truncated: true })
}

/**
 * 失败原因的人话（会话里那一句）：**不写内部码**。
 * 码本身仍在解读行 `failure_code` 与殿行 `detailRef.failureCode`，两处各管一件事。
 */
export function interpretationFailureReasonOf(code: string): string {
  if (code === 'model-unavailable') return '模型服务这次没就绪或被停用'
  if (code === 'timeout') return '模型超时没有回答'
  if (code === 'provider-error') return '模型服务返回了错误'
  if (code === 'invalid-output') return '模型这次返回的内容没法用'
  if (code === 'fact-mismatch') return '正文里引用的数对不上这次的快照'
  return '这次没有拿到可用的回答'
}
