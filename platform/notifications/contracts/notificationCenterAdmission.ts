import type { NotificationCategory } from './notificationEventCatalog'

/**
 * 「这条通知进不进消息中心」的**唯一判据**（用户 2026-12-11 定；文档 §1.2）。
 *
 * 异常 = 失败或要读者处理；常态 = 完成或提醒。**不新增字段**：`category` 已经表达了这件事，
 * 再加一个枚举就是同一事实两处声明，两边迟早不一致，而且要让所有产品跨线改一遍 manifest。
 *
 * 只有两条例外，都写在下面，且各有理由（没有理由的例外会把判据变成一张白名单）：
 * - `platform.desktop.blocked`：声明成提醒（它说的是「桌面这条没弹出来」），语义却是投递失败；
 *   而它没有别的档，移出中心就等于这条事实彻底消失；
 * - 带变体的事件按**变体语义**分档：恢复类变体（名字含 `recover`）是常态，其余变体是异常。
 *   这样不必在平台代码里点产品事件名，也不必为每个事件写一行例外。
 */
export function centerAdmissionOf(
  entry: {
    readonly id: string
    readonly category: NotificationCategory
    readonly criticalFact?: boolean
    readonly diagnostic?: boolean
    readonly bodyKeyByVariant?: Readonly<Record<string, string>>
  },
  variant?: string
): boolean {
  if (entry.id === 'platform.desktop.blocked') return true
  // 关键事实（`criticalFact`）必须是提醒类，但它「夜里也要说、额度用完降级」的落点就是中心；
  // 常态化会让超额降级变成**什么都不发**。这条按 anomaly 对待，理由写在这里，产品/架构可复核。
  if (entry.criticalFact === true) return true
  // 读者亲手点的自检：它的用途就是验证「手机这条链路通不通」，停推等于把功能删了。
  if (entry.diagnostic === true) return true
  // 恢复类变体是**常态**（用户口径：恢复不进中心、只推手机）。按变体语义判，
  // 不点任何产品/事件名——平台代码不许出现产品标识（边界守卫）。
  if (entry.bodyKeyByVariant !== undefined && variant !== undefined) {
    return !/recover/i.test(variant)
  }
  return entry.category === 'failure' || entry.category === 'needs-action'
}

/** 目录版入口：运行时只需「这条事件算不算异常」，不用自己取条目再判。 */
export function centerAdmissionFromCatalog(
  catalog: { get: (id: string) => { id: string; category: NotificationCategory; criticalFact?: boolean; bodyKeyByVariant?: Readonly<Record<string, string>> } | undefined } | undefined,
  eventTypeId: string,
  variant?: string
): boolean {
  const entry = catalog?.get(eventTypeId)
  return entry === undefined ? true : centerAdmissionOf(entry, variant)
}

/**
 * 写端：这条提交要不要**真的落库**（2026-12-12 用户：「只有失败才记录」）。
 *
 * 常态事件根本不建记录——不占额度、不参与去重、不推手机、不进中心。
 * 唯一例外是「发布频道」的锚点记录（`deliver: false`）：它不投递，只为重投核对版次而存在，
 * 而且进记录时会被摘掉中心那一面（见 `notificationCopyGate` 之后的面处理）。
 */
export function shouldPersistNotification(input: {
  catalog: { get: (id: string) => { id: string; category: NotificationCategory; criticalFact?: boolean; diagnostic?: boolean; bodyKeyByVariant?: Readonly<Record<string, string>> } | undefined } | undefined
  eventTypeId: string
  variant?: string
  deliver: boolean
}): boolean {
  if (!input.deliver) return true
  return centerAdmissionFromCatalog(input.catalog, input.eventTypeId, input.variant)
}
