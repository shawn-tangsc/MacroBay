import type { NotificationRecord } from '../contracts/notificationContracts'
import { renderAlarmTemplate } from './notificationAlarmCascade'
import { clearAlarm } from './notificationAlarmState'
import type { NotificationStoreState } from '../store/notificationStore'

/**
 * 进程内的**清位入口**（2026-12-12）：有些报警没有对应的恢复事件。
 *
 * 典型：源「停更」——恢复的表现是「又出新条目」，不会有人发一条恢复通知。
 * 情报线在那一刻调 `clearAlarmByIdentity({ eventTypeId, dedupeVars })`：
 * 把该身份的报警置 `clearedAt`，**不产生记录、不推送**（它只是状态迁移，不是一条消息）。
 *
 * 身份＝`<eventTypeId>:<dedupeKey>`；`dedupeKey` 仍由事件声明的键模板与变量算出。
 */
export function composeAlarmClearSurface(deps: {
  load: () => Promise<NotificationStoreState>
  exclusive: <T>(operation: () => Promise<T>, name?: string) => Promise<T>
  persistWithDiagnostics: (state: NotificationStoreState) => Promise<void>
  notifyChanged: () => void
  catalog: { get: (id: string) => { productId: string; dedupeKeyTemplate?: string } | undefined }
  now: () => string
}) {
  return {
    async clearAlarmByIdentity(input: {
      eventTypeId: string
      dedupeVars: Readonly<Record<string, string>>
    }): Promise<{ cleared: boolean; effect: 'cleared' | 'debounced' | 'none' }> {
      return deps.exclusive(async () => {
        const entry = deps.catalog.get(input.eventTypeId)
        if (entry?.dedupeKeyTemplate === undefined) return { cleared: false, effect: 'none' as const }
        const rendered = renderAlarmTemplate(entry.dedupeKeyTemplate, input.dedupeVars)
        const state = await deps.load()
        const result = clearAlarm(state.records, {
          eventTypeId: input.eventTypeId,
          dedupeKey: `${entry.productId}|${rendered}`,
          now: deps.now()
        })
        if (result.effect === 'none') return { cleared: false, effect: 'none' as const }
        await deps.persistWithDiagnostics({ ...state, records: result.records as NotificationRecord[] })
        deps.notifyChanged()
        return { cleared: true, effect: result.effect }
      }, 'clear-alarm')
    }
  }
}
