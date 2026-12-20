import {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '@platform/notifications/contracts/platformNotificationEvents'

import { MARKET_WATCH_NOTIFICATION_EVENT_IDS as IDS } from '../macro-market/marketWatchIdentity'
import { crossAssetReadingStoryCopy as storyCopy } from '../contracts/crossAssetReadingStoryCopy'

/**
 * 市场状态两条通知自己的两语成品句表（腿状态 / 盘中环境）。
 * 键由事件 id 机械生成，与产品旧 `notifications.ts` 逐字同值；句子归本能力 i18n。
 */
export const marketStateNotificationCopy = Object.freeze({
  'zh-CN': {
    [notificationEventTitleKey(IDS.marketStateLegStatus)]: '市场状态 · 一条线的状态变了',
    [notificationEventBodyKey(IDS.marketStateLegStatus, 'legGap')]: '{leg}这次没有交易，先不判；其余线照判。',
    [notificationEventBodyKey(IDS.marketStateLegStatus, 'legFailed')]: '{leg}这次没读上来，先不判；其余线照判。',
    [notificationEventBodyKey(IDS.marketStateLegStatus, 'legRecovered')]: '{leg}的读数回来了，从现在起重新判。',
    [notificationEventReasonKey(IDS.marketStateLegStatus)]: '缺读数的那条腿不判，状态变化照实报给你。',
    [notificationEventTitleKey(IDS.marketStateRegimeChanged)]: '市场状态 · 环境变了',
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'risk-off')]: storyCopy['zh-CN']['risk-off'],
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'discount-rate')]: storyCopy['zh-CN']['discount-rate'],
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'risk-on')]: storyCopy['zh-CN']['risk-on'],
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'risk-on-recovery')]: storyCopy['zh-CN']['risk-on-recovery'],
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'crypto-specific')]: storyCopy['zh-CN']['crypto-specific'],
    [notificationEventReasonKey(IDS.marketStateRegimeChanged)]: '市场状态变了才发这一条。'
  },
  'en-US': {
    [notificationEventTitleKey(IDS.marketStateLegStatus)]: "Market state · A line's status changed",
    [notificationEventBodyKey(IDS.marketStateLegStatus, 'legGap')]: '{leg} had no trade this time, so that line is not judged; the others still are.',
    [notificationEventBodyKey(IDS.marketStateLegStatus, 'legFailed')]: '{leg} could not be read this time, so that line is not judged; the others still are.',
    [notificationEventBodyKey(IDS.marketStateLegStatus, 'legRecovered')]: '{leg} is readable again and is judged from now on.',
    [notificationEventReasonKey(IDS.marketStateLegStatus)]: 'A line with no reading is not judged; the change itself is reported.',
    [notificationEventTitleKey(IDS.marketStateRegimeChanged)]: 'Market state · Environment changed',
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'risk-off')]: storyCopy['en-US']['risk-off'],
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'discount-rate')]: storyCopy['en-US']['discount-rate'],
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'risk-on')]: storyCopy['en-US']['risk-on'],
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'risk-on-recovery')]: storyCopy['en-US']['risk-on-recovery'],
    [notificationEventBodyKey(IDS.marketStateRegimeChanged, 'crypto-specific')]: storyCopy['en-US']['crypto-specific'],
    [notificationEventReasonKey(IDS.marketStateRegimeChanged)]: 'Sent only when the market state changes.'
  }
})
