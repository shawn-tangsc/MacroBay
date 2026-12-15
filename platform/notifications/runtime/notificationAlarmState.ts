import type { NotificationRecord } from '../contracts/notificationContracts'

/**
 * 报警即状态（用户 2026-12-11，参照电力系统的遥信/遥测上送）。
 *
 * 三条规矩，与「消息流水」相反：
 * 1. **身份＝对象＋问题类型**，就是记录的 `dedupeKey`。同一条报警持续发生时，
 *    不新建、不重推、**不累加次数**——读者关心的是「现在坏着」，不是「坏了几次」。
 * 2. **只上送变位**：进入异常报一次（建记录）；恢复时置 `clearedAt`，不新建一条。
 * 3. **抖动抑制**：进入异常后 `debounceMs`（默认 60 秒）内就自愈的，视为没发生——
 *    直接把这条记录删掉，不上送、不留痕（留痕在诊断日志里）。
 */
export const ALARM_DEBOUNCE_MS = 60_000

/** 这条记录算不算「仍在发生的报警」：有记录、且没有 `clearedAt`。 */
/**
 * 报警身份＝`<eventTypeId>:<dedupeKey>`（2026-12-12，架构师指出的缺陷）。
 *
 * 只比 `dedupeKey` 不行：`sourceIssue` 给「连续失败」和「停更」产出的是**同一个键**，
 * 于是从属报警会被当成重复吞掉；清位也可能清到另一条事件上。
 * 身份只有这一处定义，`dedupeKey` 仍是键模板产出的东西。
 */
export function alarmIdentityOf(record: Pick<NotificationRecord, 'eventTypeId' | 'dedupeKey'>): string {
  return `${record.eventTypeId}:${record.dedupeKey ?? ''}`
}

export function isActiveAlarm(record: NotificationRecord): boolean {
  return record.clearedAt === undefined
}

/**
 * 恢复：把同一身份的报警标成已恢复；若它还没熬过抖动窗，整条删掉（等于没发生）。
 * 返回新的记录表与「这次做了什么」，调用方据此决定要不要再上送一条恢复。
 */
export function clearAlarm(
  records: readonly NotificationRecord[],
  input: { eventTypeId: string; dedupeKey: string; now: string; debounceMs?: number }
): { records: NotificationRecord[]; effect: 'cleared' | 'debounced' | 'none' } {
  const identity = `${input.eventTypeId}:${input.dedupeKey}`
  const index = records.findIndex((record) => alarmIdentityOf(record) === identity && record.clearedAt === undefined)
  if (index < 0) return { records: [...records], effect: 'none' }
  const alarm = records[index]!
  const age = Date.parse(input.now) - Date.parse(alarm.createdAt)
  const debounceMs = input.debounceMs ?? ALARM_DEBOUNCE_MS
  // 抖动窗内自愈：这条从来没被读者看见过，删掉它（不是标恢复）。
  if (Number.isFinite(age) && age < debounceMs) {
    return { records: records.filter((_record, position) => position !== index), effect: 'debounced' }
  }
  const next = [...records]
  next[index] = { ...alarm, clearedAt: input.now, updatedAt: input.now }
  return { records: next, effect: 'cleared' }
}
