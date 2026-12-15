import type { NotificationRecord } from '../contracts/notificationContracts'
import { alarmVarsOf, applyAlarmClearRecords } from './notificationAlarmTransitions'
import type { NotificationStoreState } from '../store/notificationStore'

/**
 * 常态事件不落库，但**恢复事件仍要关门**（2026-12-12）。
 *
 * 恢复事件按声明是 `completed`（常态），所以它自己不建记录；可它带着 `clears`，
 * 必须把目标报警置 `clearedAt`——否则「恢复关闭报警」整条断掉。
 * 这里只做这一件事：执行清位、必要时落库广播，然后让调用方返回 `ignored`。
 */
export async function applyClearForIgnoredSubmit(input: {
  request: { dedupeVars?: unknown; bodyVariant?: string }
  entry: { clears?: { eventTypeId: string; sameVar: string } } | undefined
  catalog: { get: (id: string) => { productId: string; dedupeKeyTemplate?: string } | undefined }
  load: () => Promise<NotificationStoreState>
  persistWithDiagnostics: (state: NotificationStoreState) => Promise<void>
  notifyChanged: () => void
  now: string
}): Promise<void> {
  if (input.entry?.clears === undefined) return
  const state = await input.load()
  const records = applyAlarmClearRecords({
    records: state.records as NotificationRecord[],
    entry: input.entry,
    vars: alarmVarsOf(input.request.dedupeVars),
    catalog: input.catalog,
    now: input.now
  })
  if (records.length === state.records.length && records.every((record, index) => record === state.records[index])) return
  await input.persistWithDiagnostics({ ...state, records })
  input.notifyChanged()
}
