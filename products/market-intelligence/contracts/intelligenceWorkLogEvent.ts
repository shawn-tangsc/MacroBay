/**
 * 殿的实时叫醒：`intelligence.workLog.appended`。
 *
 * **载荷只有 `{ maxSeq }`，不带行内容**（设计 §7.1，用户 2026-12-09 定）。理由一句话：
 * 推送会丢、会重、会乱序；行内容一旦进事件，事件就成了第二份真相。读方收到只做一件事——
 * 用自己手里的游标去拉 `workLog.list` 增量；拉到什么以读口为准。
 *
 * 由此有两条读法，写在契约里免得下次改错：
 * 1. **事件是叫醒，不是事实**：`maxSeq` 小等于游标时可以不理；拉取失败显示错误态 + 重试，
 *    **不许**把「拉失败」画成「没有新记录」。
 * 2. **一次提交一次事件**：多行同批写只发一次，带本批最大 `seq`；回滚不发（行不在库里）。
 */
export const INTELLIGENCE_WORK_LOG_APPENDED_EVENT = 'intelligence.workLog.appended'

export type WorkLogAppendedPayload = Readonly<{
  /** 本批写入里最大的 `seq`。读方拿它和自己的游标比，决定要不要拉。 */
  maxSeq: number
}>

/**
 * 形状不对就整条丢掉：读方不许因为一条畸形载荷去「全量重读」。
 *
 * 只认正整数的 `maxSeq`——`0` 不是一批写入的游标（空批不发事件），负数与小数是坏载荷。
 */
export function parseWorkLogAppended(raw: unknown): WorkLogAppendedPayload | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const candidate = raw as Readonly<{ maxSeq?: unknown }>
  const maxSeq = candidate.maxSeq
  if (typeof maxSeq !== 'number' || !Number.isSafeInteger(maxSeq) || maxSeq <= 0) return undefined
  return Object.freeze({ maxSeq })
}
