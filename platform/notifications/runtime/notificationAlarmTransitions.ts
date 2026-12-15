import type { NotificationRecord } from '../contracts/notificationContracts'
import type { NotificationDiagnosticsSink } from '../contracts/notificationContracts'
import { ALARM_CASCADE_PAIRS, cascadeSuppressorOf, dedupeTemplateOf, renderAlarmTemplate } from './notificationAlarmCascade'
import { clearAlarm } from './notificationAlarmState'

/**
 * 报警两处状态迁移的**唯一接线点**（2026-12-11）：
 * - 恢复事件按声明里的 `clears` 把目标报警置 `clearedAt`；
 * - 从属报警在根源 active 时**只压上送**，不压列表。
 *
 * 抽出来是为了运行时的体积线，也因为这两件事都是「按一张表做事」，不该散在提交路径里。
 */
export type CascadeDecision = { reason: 'alarm-suppressed'; rootRecordId: string }

/** 从提交端拿对象变量：`dedupeVars` 是判别联合，只有 template 那一支有 `vars`。 */
export function alarmVarsOf(dedupeVars: unknown): Readonly<Record<string, string>> {
  const vars = (dedupeVars as { vars?: unknown } | null | undefined)?.vars
  if (vars === null || typeof vars !== 'object') return {}
  return vars as Record<string, string>
}

export function cascadeDecisionFor(input: {
  records: readonly NotificationRecord[]
  eventTypeId: string
  vars: Readonly<Record<string, string>>
  catalog: { get: (id: string) => { dedupeKeyTemplate?: string } | undefined }
}): CascadeDecision | undefined {
  const root = cascadeSuppressorOf(input)
  return root === null ? undefined : { reason: 'alarm-suppressed', rootRecordId: root.id }
}

/** 这次提交是不是一条恢复事件；是的话算出它要清的那条报警的 dedupeKey。 */
export function clearTargetOf(input: {
  entry: { clears?: { eventTypeId: string; sameVar: string } } | undefined
  vars: Readonly<Record<string, string>>
  catalog: { get: (id: string) => { productId: string; dedupeKeyTemplate?: string } | undefined }
}): string | null {
  const clears = input.entry?.clears
  if (clears === undefined) return null
  const objectId = input.vars[clears.sameVar]
  if (objectId === undefined) return null
  const target = input.catalog.get(clears.eventTypeId)
  if (target?.dedupeKeyTemplate === undefined) return null
  const template = renderAlarmTemplate(target.dedupeKeyTemplate, { [clears.sameVar]: objectId })
  return `${target.productId}|${template}`
}

/**
 * 恢复：把目标报警置 cleared（窗内则删掉）。返回新记录表与效果，调用方负责落库。
 * 找不到目标（对象对不上、已经清过）时返回原样，不新建任何东西。
 */
export function applyAlarmClear(input: {
  records: readonly NotificationRecord[]
  entry: { clears?: { eventTypeId: string; sameVar: string } } | undefined
  vars: Readonly<Record<string, string>>
  catalog: { get: (id: string) => { productId: string; dedupeKeyTemplate?: string } | undefined }
  now: string
}): { records: NotificationRecord[]; effect: 'cleared' | 'debounced' | 'none' } {
  const dedupeKey = clearTargetOf(input)
  if (dedupeKey === null) return { records: [...input.records], effect: 'none' }
  return clearAlarm(input.records, { eventTypeId: input.entry!.clears!.eventTypeId, dedupeKey, now: input.now })
}

/** 抑制诊断：说清被哪条根源压住，便于排查「为什么这条没上手机」。 */
export function reportCascadeSuppression(input: {
  diagnostics: NotificationDiagnosticsSink
  recordId: string
  eventTypeId: string
  rootRecordId: string
  now: string
}): void {
  input.diagnostics({
    code: 'alarm-suppressed',
    level: 'info',
    eventTypeId: input.eventTypeId,
    recordId: input.recordId,
    reason: `root:${input.rootRecordId}`,
    at: input.now
  })
}

export { ALARM_CASCADE_PAIRS }

/** 运行时的一步：算出这次要不要压上送，并把理由记成诊断。 */
export function prepareAlarmTransitions(input: {
  records: readonly NotificationRecord[]
  record: NotificationRecord
  vars: Readonly<Record<string, string>>
  catalog: { get: (id: string) => { dedupeKeyTemplate?: string } | undefined }
  diagnostics: NotificationDiagnosticsSink
  now: string
}): { suppression?: 'alarm-suppressed' } {
  const cascade = cascadeDecisionFor({ records: input.records, eventTypeId: input.record.eventTypeId, vars: input.vars, catalog: input.catalog })
  if (cascade === undefined) return {}
  reportCascadeSuppression({ diagnostics: input.diagnostics, recordId: input.record.id, eventTypeId: input.record.eventTypeId, rootRecordId: cascade.rootRecordId, now: input.now })
  return { suppression: cascade.reason }
}

/** 纯函数版：恢复事件清目标报警，返回新的记录表（与记录插入同一次落库）。 */
export function applyAlarmClearRecords(input: {
  records: readonly NotificationRecord[]
  entry: { clears?: { eventTypeId: string; sameVar: string } } | undefined
  vars: Readonly<Record<string, string>>
  catalog: { get: (id: string) => { productId: string; dedupeKeyTemplate?: string } | undefined }
  now: string
}): NotificationRecord[] {
  return applyAlarmClear(input).records
}

/** 运行时的一步：恢复事件清目标报警；返回 true 表示记录表变了、需要落库。 */
export async function persistAlarmClear(input: {
  records: readonly NotificationRecord[]
  entry: { clears?: { eventTypeId: string; sameVar: string } } | undefined
  vars: Readonly<Record<string, string>>
  catalog: { get: (id: string) => { productId: string; dedupeKeyTemplate?: string } | undefined }
  now: string
  persist: (records: NotificationRecord[]) => Promise<void>
  notifyChanged: () => void
}): Promise<boolean> {
  const cleared = applyAlarmClear({ records: input.records, entry: input.entry, vars: input.vars, catalog: input.catalog, now: input.now })
  if (cleared.effect === 'none') return false
  await input.persist(cleared.records)
  input.notifyChanged()
  return true
}
