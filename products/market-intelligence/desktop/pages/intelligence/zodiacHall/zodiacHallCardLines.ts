import type { WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'

/**
 * 殿卡片的一条数据行（Chief 2026-12-11）：`{period} · {releasedOn} · {summary}`。
 *
 * 边界：
 * 1. **只搬槽位与分隔符**，不往句子里加词；摘要那句话归写侧的 `payload.summary`。
 * 2. **缺摘要整行不渲染**，期次与发布日不单独成行（一条没有「预期什么」的期次，读者用不上）。
 * 3. 三条槽位各缺各不印：空白不算有值，不留空槽、不留连续分隔符。
 * 4. 没有期次/发布日的普通行返回 `null`，由原来的摘要行接管——同一句摘要不画两遍。
 */
export type ZodiacHallCardSource = Pick<WorkLogListItem, 'titleParams' | 'summary'>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export function broadcastSummaryLineOf(item: ZodiacHallCardSource): string | null {
  const summary = textOf(item.summary)
  if (summary === '') return null
  const period = textOf(item.titleParams.period)
  const releasedOn = textOf(item.titleParams.releasedOn)
  if (period === '' && releasedOn === '') return null
  return [period, releasedOn, summary].filter((part) => part !== '').join(' · ')
}
