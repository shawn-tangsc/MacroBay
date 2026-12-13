/**
 * 殿列表「这一行要不要汇报」的**唯一判据**（用户 2026-12-12：「看不出在干嘛的一律删」）。
 *
 * 为什么要单独成文件（2026-12-14）：判据原先只活在渲染层，分页在读口——殿先取最近 50 行、
 * 再筛掉不可汇报的，当天的行一多，首屏就只剩两三条，看着像「只显示当天」。
 * 现在判据只在这里一份：读口拿它筛（`reportableOnly`），殿渲染前不再二次筛。
 *
 * 判据只看行自身的四样，不判内容好坏：
 * 1. 有对象（占位文本不算）；
 * 2. 有摘要（`payload.summary`，占位不算）；
 * 3. 有记录数（`detailRef.records`，0 也算「说过有几条」）；
 * 4. 对账过（`detailRef.reconciled`）。
 * 小道童那一行例外（用户 2026-12-13）：它第二行放群名，没对象也要在殿里。
 */
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from './workLogFacts'

export type WorkLogListFacts = Readonly<{
  actorKey: string
  titleParams: Readonly<Record<string, unknown>>
  summary?: string
  recordCount?: number
  detailRef: Readonly<Record<string, unknown>>
}>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** 有没有真对象：空串与「对象未提供」这类占位都不算内容。 */
export function hasReportableObjectOf(facts: WorkLogListFacts): boolean {
  const object = textOf(facts.titleParams.object)
  return object !== '' && !object.includes(WORK_LOG_OBJECT_UNAVAILABLE)
}

export function isReportableWorkLogOf(facts: WorkLogListFacts): boolean {
  // 小道童的测试单没有「干支 · 场所」，第二行就是群名——不能因为没对象就整行消失。
  if (facts.actorKey === 'chief') return true
  if (hasReportableObjectOf(facts)) return true
  const summary = textOf(facts.summary)
  if (summary !== '' && !summary.includes(WORK_LOG_SUMMARY_UNAVAILABLE)) return true
  if (facts.recordCount !== undefined) return true
  return facts.detailRef.reconciled === true
}
