import {
  notificationEventBodyKey, notificationEventReasonKey, notificationEventTitleKey
} from '@platform/notifications/contracts/platformNotificationEvents'
import { CALENDAR_NOTIFICATION_EVENT_IDS as IDS } from '../application/eventWatchIdentity'

/**
 * 日历域通知事件的两语文案（句子随能力）。
 *
 * 平台按事件 id 解析兜底时会读这张表；产品 `desktop/shared/i18n/text/notifications.ts`
 * 把它 spread 进整体通知文案表。键一律用平台键函数 + 能力事件 id 生成，不手写全串。
 */
export const calendarNotificationCopy: Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<string, string>>>> =
  Object.freeze({
    'zh-CN': Object.freeze({
      [notificationEventTitleKey(IDS.eventUpcoming)]: '日历事件即将开始',
      [notificationEventBodyKey(IDS.eventUpcoming)]: '按你设定的提前量提醒：有一条日历事件快开始了。',
      [notificationEventReasonKey(IDS.eventUpcoming)]: '你打开了日历事件的开始前提醒。',

      [notificationEventTitleKey(IDS.refreshFailed)]: '日历刷新失败',
      [notificationEventBodyKey(IDS.refreshFailed, 'input-invalid')]: '{source} 这次没刷新成功：请求没有通过校验。已有事件还在，不会丢。',
      [notificationEventBodyKey(IDS.refreshFailed, 'credential-not-configured')]: '{source} 这次没刷新成功：还没有配置凭据。已有事件还在，不会丢。',
      [notificationEventBodyKey(IDS.refreshFailed, 'response-unavailable')]: '{source} 这次没刷新成功：来源没有响应。已有事件还在，不会丢。',
      [notificationEventBodyKey(IDS.refreshFailed, 'archive-unavailable')]: '{source} 这次没刷新成功：证据归档不可用。已有事件还在，不会丢。',
      [notificationEventBodyKey(IDS.refreshFailed, 'parse-unavailable')]: '{source} 这次没刷新成功：返回的内容没能解析出来。已有事件还在，不会丢。',
      [notificationEventBodyKey(IDS.refreshFailed, 'storage-unavailable')]: '{source} 这次没刷新成功：本地存储不可用。已有事件还在，不会丢。',
      [notificationEventBodyKey(IDS.refreshFailed, 'storage-pressure')]: '{source} 这次没刷新成功：本地存储空间受限。已有事件还在，不会丢。',
      [notificationEventBodyKey(IDS.refreshFailed, 'no-code')]: '{source} 这次没刷新成功。已有事件还在，不会丢。',
      [notificationEventReasonKey(IDS.refreshFailed)]: '市场日历的一次刷新没有完成。',

      [notificationEventTitleKey(IDS.valueFilled)]: '🐂 丑牛 · 网上补到值',
      [notificationEventBodyKey(IDS.valueFilled)]: '这条事件补到了新读数，来源写着域名。',
      [notificationEventReasonKey(IDS.valueFilled)]: '你打开了日历事件的网上补值通知。',

      [notificationEventTitleKey(IDS.interpretation)]: '🐂 丑牛 · 发布解读 · {object}',
      [notificationEventBodyKey(IDS.interpretation)]: '这一期发布的解读出来了，全文在应用里的日历详情。',
      [notificationEventReasonKey(IDS.interpretation)]: '你打开了日历事件的发布解读。'
    }),
    'en-US': Object.freeze({
      [notificationEventTitleKey(IDS.eventUpcoming)]: 'A calendar event starts soon',
      [notificationEventBodyKey(IDS.eventUpcoming)]: 'A reminder at the lead time you set: a calendar event is about to start.',
      [notificationEventReasonKey(IDS.eventUpcoming)]: 'You turned on the reminder before calendar events start.',

      [notificationEventTitleKey(IDS.refreshFailed)]: 'Calendar refresh failed',
      [notificationEventBodyKey(IDS.refreshFailed, 'input-invalid')]: '{source} did not refresh this time: the request was rejected as invalid. The events you already have are still there.',
      [notificationEventBodyKey(IDS.refreshFailed, 'credential-not-configured')]: '{source} did not refresh this time: no credential is configured. The events you already have are still there.',
      [notificationEventBodyKey(IDS.refreshFailed, 'response-unavailable')]: '{source} did not refresh this time: the source did not respond. The events you already have are still there.',
      [notificationEventBodyKey(IDS.refreshFailed, 'archive-unavailable')]: '{source} did not refresh this time: the evidence archive is unavailable. The events you already have are still there.',
      [notificationEventBodyKey(IDS.refreshFailed, 'parse-unavailable')]: '{source} did not refresh this time: the response could not be parsed. The events you already have are still there.',
      [notificationEventBodyKey(IDS.refreshFailed, 'storage-unavailable')]: '{source} did not refresh this time: local storage is unavailable. The events you already have are still there.',
      [notificationEventBodyKey(IDS.refreshFailed, 'storage-pressure')]: '{source} did not refresh this time: local storage is short of space. The events you already have are still there.',
      [notificationEventBodyKey(IDS.refreshFailed, 'no-code')]: '{source} did not refresh this time. The events you already have are still there.',
      [notificationEventReasonKey(IDS.refreshFailed)]: 'A market-calendar refresh did not finish.',

      [notificationEventTitleKey(IDS.valueFilled)]: '🐂 Ox · Value filled from web',
      [notificationEventBodyKey(IDS.valueFilled)]: 'This event got a new reading, with its source domain.',
      [notificationEventReasonKey(IDS.valueFilled)]: 'You turned on web value updates for calendar events.',

      [notificationEventTitleKey(IDS.interpretation)]: '🐂 Ox · Release interpretation · {object}',
      [notificationEventBodyKey(IDS.interpretation)]: 'This release has an interpretation; the full text is in its calendar details.',
      [notificationEventReasonKey(IDS.interpretation)]: 'You turned on the release interpretation for calendar events.'
    })
  })
