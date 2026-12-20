import type { NotificationEventDeclaration } from './notificationEventCatalog'
import {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from './platformNotificationEvents'

/**
 * 声明一条能力/产品通知事件：键由 id 机械生成（平台同一处 `notification.event.<id>.*`），
 * 不手写键——事件改名时手写的键会静默落空。
 */
export function notificationEvent(
  id: string,
  input: Omit<NotificationEventDeclaration, 'id' | 'titleKey' | 'reasonKey' | 'bodyKey' | 'bodyKeyByVariant'> & {
    /** 这条事件有正文句（`…body`）。 */
    body?: boolean
    /** 同一事件两种正文时给变体名，键为 `…body.<variant>`。 */
    bodyVariants?: readonly string[]
  }
): NotificationEventDeclaration {
  const { body, bodyVariants, ...rest } = input
  return {
    id,
    titleKey: notificationEventTitleKey(id),
    reasonKey: notificationEventReasonKey(id),
    ...(body ? { bodyKey: notificationEventBodyKey(id) } : {}),
    ...(bodyVariants
      ? { bodyKeyByVariant: Object.fromEntries(bodyVariants.map((variant) => [variant, notificationEventBodyKey(id, variant)])) }
      : {}),
    ...rest
  }
}
