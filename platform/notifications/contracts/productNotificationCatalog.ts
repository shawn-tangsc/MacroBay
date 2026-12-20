import type { NotificationCopyTableSet } from './notificationCopyPort'
import type { NotificationEventDeclaration, NotificationEventPolicyEntry } from './notificationEventCatalog'

/**
 * 产品通知目录的一项：平台通知运行时只读这一份注入数据。
 *
 * 通知事件与批准档位归能力/产品自己的声明，文案归产品/能力 i18n；产品层只做装配聚合，
 * 不再把这些数据塞回 `ProductManifest`（§4.1.12）。
 */
export type ProductNotificationCatalog = Readonly<{
  productId: string
  events: readonly NotificationEventDeclaration[]
  approval?: Readonly<Record<string, NotificationEventPolicyEntry>>
  copy: NotificationCopyTableSet
  producerClaims?: readonly string[]
  producerPlatformDelivers?: readonly string[]
}>
