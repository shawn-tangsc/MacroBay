import {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '@platform/notifications/contracts/platformNotificationEvents'

import { DATA_SOURCES_NOTIFICATION_EVENT_IDS as IDS } from '../contracts/notificationEventIds'

/**
 * 来源健康两条通知的两语成品句表（键与产品旧 `notifications.ts` / 事件声明逐字同值）。
 * 事件声明仍在产品通知目录；句子归本能力 i18n。
 */
export const sourceNotificationCopy = Object.freeze({
  'zh-CN': {
    [notificationEventTitleKey(IDS.sourceConsecutiveFailed)]: '{sourceName} 连续失败 {failures} 次',
    [notificationEventBodyKey(IDS.sourceConsecutiveFailed)]: '这个来源一直取不到数据，去设置检查密钥或代理。',
    [notificationEventReasonKey(IDS.sourceConsecutiveFailed)]: '同一个来源连续三次失败，提醒一次。',
    [notificationEventTitleKey(IDS.sourceStale)]: '{sourceName} 这段时间没有新内容',
    [notificationEventBodyKey(IDS.sourceStale)]: '这个源在它的静默窗口内没有带来新条目。去设置里检查它的开关和连接。',
    [notificationEventReasonKey(IDS.sourceStale)]: '最后一条新内容出现在这个窗口之前，之后的采集都没有带来新条目。'
  },
  'en-US': {
    [notificationEventTitleKey(IDS.sourceConsecutiveFailed)]: '{sourceName} failed {failures} times in a row',
    [notificationEventBodyKey(IDS.sourceConsecutiveFailed)]: 'This source keeps returning nothing. Check its key or proxy in settings.',
    [notificationEventReasonKey(IDS.sourceConsecutiveFailed)]: 'The same source failed three times in a row, so it is mentioned once.',
    [notificationEventTitleKey(IDS.sourceStale)]: '{sourceName} has had no new items',
    [notificationEventBodyKey(IDS.sourceStale)]: 'This source brought no new items for longer than its silence window. Check its switch and connection in settings.',
    [notificationEventReasonKey(IDS.sourceStale)]: 'The last new item arrived before this window; collections since then brought nothing new.'
  }
} as const)
