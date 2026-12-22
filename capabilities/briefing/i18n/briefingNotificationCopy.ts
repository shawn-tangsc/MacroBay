import {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '@platform/notifications/contracts/platformNotificationEvents'

import {
  BRIEFING_NOTIFICATION_EVENT_IDS as IDS,
  OPEN_BRIEFING_ACTION_KEY
} from '../contracts/briefingIdentity'

/**
 * 日报三条通知（failure / ready / timezone invalid）自己的两语成品句表。
 *
 * 键与产品 `notification.ts` 逐字同值（事件 id 由 `briefingIdentity` 给出）；事件声明本身仍留产品。
 */
export const briefingNotificationCopy = {
  'zh-CN': {
    [notificationEventTitleKey(IDS.briefingFailed)]: '日报没生成出来',
    [notificationEventBodyKey(IDS.briefingFailed, 'not-generated')]: '{date} {time} {language}这一期没有生成出来。',
    [notificationEventBodyKey(IDS.briefingFailed, 'editorial-missing')]: '{date} {time} {language}这一期数据齐了，但解读没出来。',
    [notificationEventReasonKey(IDS.briefingFailed)]: '这一期跑完了仍然失败。',
    [notificationEventTitleKey(IDS.briefingReady)]: '日报已完成',
    [notificationEventBodyKey(IDS.briefingReady)]: '{date} {time} {language}这一期已经生成。',
    [notificationEventReasonKey(IDS.briefingReady)]: '你订阅了日报完成提醒。',
    [notificationEventTitleKey(IDS.timezoneInvalid)]: '时区无效，自动生成已暂停',
    [notificationEventBodyKey(IDS.timezoneInvalid)]: '去设置里改成有效的时区，日报会恢复自动生成。',
    [notificationEventReasonKey(IDS.timezoneInvalid)]: '设置里的时区读不出来。',
    [OPEN_BRIEFING_ACTION_KEY]: '打开日报'
  },
  'en-US': {
    [notificationEventTitleKey(IDS.briefingFailed)]: 'The daily briefing did not generate',
    [notificationEventBodyKey(IDS.briefingFailed, 'not-generated')]: 'The {date} {time} {language} edition failed to generate.',
    [notificationEventBodyKey(IDS.briefingFailed, 'editorial-missing')]: 'The {date} {time} {language} edition has its data ready but no interpretation.',
    [notificationEventReasonKey(IDS.briefingFailed)]: 'This edition finished its run and still failed.',
    [notificationEventTitleKey(IDS.briefingReady)]: 'Daily brief is ready',
    [notificationEventBodyKey(IDS.briefingReady)]: 'The {date} {time} {language} edition is ready.',
    [notificationEventReasonKey(IDS.briefingReady)]: 'You subscribed to briefing-ready notices.',
    [notificationEventTitleKey(IDS.timezoneInvalid)]: 'Invalid time zone, automatic generation paused',
    [notificationEventBodyKey(IDS.timezoneInvalid)]: 'Set a valid time zone in settings and the briefing will generate automatically again.',
    [notificationEventReasonKey(IDS.timezoneInvalid)]: 'The configured time zone cannot be read.',
    [OPEN_BRIEFING_ACTION_KEY]: 'Open briefing'
  }
} as const

export type BriefingNotificationCopy = typeof briefingNotificationCopy
