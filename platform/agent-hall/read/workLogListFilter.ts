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
 * 固定角色（chief / channel-bot）**不进任务列表**（用户 2026-12-18 决定，推翻 2026-12-13 的
 * 「固定角色恒进殿」）：它们的动作只在左侧 zsh 流水里有记录；工作记录照写、详情照旧可读，
 * 但列表隐藏——连 running / failed 也不因「状态即内容」漏回来。
 *
 * **进行中与失败一定留（用户 2026-12-15）**：`running` 那行还没有摘要（摘要在结论落库后才算得出来），
 * `failed` 那行可能一条内容都没有——但「它现在在跑」「它失败了」本身就是读者要看的，不能因为
 * 「看不出内容」被删掉。这条只放开这两个状态：`skipped` 仍按老规矩不进殿（12-11 定的边界）。
 */
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from './workLogFacts'

export type WorkLogListFacts = Readonly<{
  actorKey: string
  /** 行状态：`running` / `failed` 必留；`skipped` 不因这条进殿。 */
  status?: string
  /** 写方自己的记录结构：2026-12-20 起 `stopped`（已中止）行带 `payload.detail` 原因句时也必留。 */
  payload?: Readonly<Record<string, unknown>>
  titleParams: Readonly<Record<string, unknown>>
  summary?: string
  recordCount?: number
  detailRef: Readonly<Record<string, unknown>>
}>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** 固定角色（chief / channel-bot）：任务列表隐藏它们，但读口要能单独报告被隐藏的行数。 */
export function isFixedRoleWorkLogActor(actorKey: string): boolean {
  return actorKey === 'chief' || actorKey === 'channel-bot'
}

/** 有没有真对象：空串与「对象未提供」这类占位都不算内容。 */
export function hasReportableObjectOf(facts: WorkLogListFacts): boolean {
  const object = textOf(facts.titleParams.object)
  return object !== '' && !object.includes(WORK_LOG_OBJECT_UNAVAILABLE)
}

export function isReportableWorkLogOf(facts: WorkLogListFacts): boolean {
  // 固定角色（chief 自测/拉群、channel-bot 频道应答）只进 zsh 流水，不进任务列表（2026-12-18 用户决定）。
  if (isFixedRoleWorkLogActor(facts.actorKey)) return false
  // 进行中与失败：状态本身就是内容，不拿「有没有对象/摘要」再判一次。
  if (facts.status === 'running' || facts.status === 'failed') return true
  // 已中止/已过期（2026-12-20：`stale` 运行落 stopped）：这一单跑过、没产出，原因句就是它的内容。
  // `skipped` 仍按 12-11 不进殿默认列表，不因这一条放行。
  if (facts.status === 'stopped' && textOf(facts.payload?.detail) !== '') return true
  if (hasReportableObjectOf(facts)) return true
  const summary = textOf(facts.summary)
  if (summary !== '' && !summary.includes(WORK_LOG_SUMMARY_UNAVAILABLE)) return true
  if (facts.recordCount !== undefined) return true
  return facts.detailRef.reconciled === true
}
