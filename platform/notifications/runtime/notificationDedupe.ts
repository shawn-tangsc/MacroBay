import type { NotificationPriority } from '../contracts/notificationContracts'
import type { NotificationRecord } from '../contracts/notificationContracts'
import type { NotificationRequest } from '../contracts/notificationContracts'
import type { NotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { isActiveNotification } from '../store/notificationStore'

/**
 * 合并目标 = **该键最近一条仍在保留期内的记录**（契约 §7.2），不是「数组里第一条」。
 *
 * 旧写法用 `records.find`：它能取到最近一条，完全依赖 runtime 每次都用
 * `[record, ...state.records]` 头插；有人改成追加或重排，就会静默并进已过期的旧行，
 * 而且不会有任何报错。同键两行（一旧一新）在 `condition` 类事件里是合法状态：
 * 窗口过期后新起一行，旧行留在中心不动。
 */
export function findActiveDuplicate(
  records: NotificationRecord[],
  request: NotificationRequest,
  now: string,
  /**
   * `condition` 事件的**滚动窗口**（毫秒）。给了它，只有「最近一次更新还在窗口内」的记录才算合并目标；
   * 窗口外的同键记录留在中心不动，这次提交开新行。
   *
   * 这是「键里不带时间」之后必须有的另一半：键说「这是同一件事」，窗口说「还在同一个时段里吗」。
   * 少任何一半都不成立——只有键，第二天的读数会并进昨天的记录（读者看到「昨天的旧读数 + 今天的次数」）；
   * 只有窗口，没有稳定的键，同一时段会被拆成好几条。
   */
  conditionWindowMs?: number
): NotificationRecord | undefined {
  if (!request.dedupeKey) return undefined
  const nowMs = Date.parse(now)
  let newest: NotificationRecord | undefined
  for (const record of records) {
    // 身份带事件类型：同一 dedupeKey 可能被两条不同事件共用（`sourceIssue` 就是），
    // 只比键会把从属报警当重复吞掉（2026-12-12）。旧提交形状没有 `eventTypeId`，用 `sourceId` 顶上。
    // 只有新提交形状带 `eventTypeId`（计划器会写上事件 id）；老形状没有它，按旧行为只比键。
    const wantedType = (request as { eventTypeId?: string }).eventTypeId
    if (record.dedupeKey !== request.dedupeKey || !isActiveNotification(record, now)) continue
    // 已恢复（清位）的报警**不许再当合并目标**：它已经是历史，新的发生必须是新的一条。
    // 这条不能下沉进 `isActiveNotification`——那个谓词还管「中心里显不显示」，而中心必须
    // 继续列出近期已恢复的报警；把清位算成不活动，会把读者还没看过的恢复记录一起抹掉。
    if (record.clearedAt !== undefined) continue
    if (wantedType !== undefined && record.eventTypeId !== wantedType) continue
    if (conditionWindowMs !== undefined) {
      const updatedMs = Date.parse(record.updatedAt)
      // 时间戳读不出来就当作窗口外：宁可开新行，也不把两天的事并成一条。
      if (!Number.isFinite(updatedMs) || nowMs - updatedMs > conditionWindowMs) continue
    }
    if (newest === undefined || record.createdAt > newest.createdAt) newest = record
  }
  return newest
}

/**
 * 这次提交该用多大的合并时间窗。
 *
 * `condition` 事件只在「最近一次更新还在窗口内」时合并，窗口外开新行——这是键里不带时间之后
 * 必须有的另一半。**报警例外**：报警走遥信状态机（进入报一次、恢复清一次），时间窗对它是错的
 * 判据，一条长期没恢复的报警会在第 2 天被劈成第二条，与「同一对象同一问题只有一条」直接打架
 * （2026-12-12 产品口径）。报警的全集从 `clears` 派生（`isAlarmTarget`），不另立字段。
 */
export function conditionWindowFor(
  catalog: Pick<NotificationEventCatalog, 'get' | 'isAlarmTarget'> | undefined,
  eventTypeId: string
): number | undefined {
  const entry = catalog?.get(eventTypeId)
  if (entry?.dedupeUnit !== 'condition') return undefined
  if (catalog?.isAlarmTarget(eventTypeId) === true) return undefined
  return entry.conditionWindowMs
}

export function shouldBypassThrottle(priority: NotificationPriority): boolean {
  return priority === 'urgent'
}
