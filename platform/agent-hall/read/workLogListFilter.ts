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

/**
 * 「只按内容看，这一行可不可汇报」——不含固定角色判据。
 *
 * 固定角色隐藏说明与首页数据补全都按这条算：只有**本来可汇报、仅因固定角色这一条被藏**的行
 * 才算「隐藏的固定角色行」；无对象/无摘要/对账之外的其他隐藏原因不能算到固定角色头上。
 */
export function isReportableWorkLogContentOf(facts: WorkLogListFacts): boolean {
  // 进行中与失败：状态本身就是内容，不拿「有没有对象/摘要」再判一次。
  if (facts.status === 'running' || facts.status === 'failed') return true
  if (hasReportableObjectOf(facts)) return true
  const summary = textOf(facts.summary)
  if (summary !== '' && !summary.includes(WORK_LOG_SUMMARY_UNAVAILABLE)) return true
  if (facts.recordCount !== undefined) return true
  return facts.detailRef.reconciled === true
}

export function isReportableWorkLogOf(facts: WorkLogListFacts): boolean {
  // 固定角色（chief 自测/拉群、channel-bot 频道应答）只进 zsh 流水，不进任务列表（2026-12-18 用户决定）。
  if (isFixedRoleWorkLogActor(facts.actorKey)) return false
  return isReportableWorkLogContentOf(facts)
}
