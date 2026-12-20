import {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '@platform/notifications/contracts/platformNotificationEvents'

import { MARKET_WATCH_NOTIFICATION_EVENT_IDS as IDS } from '../macro-market/marketWatchIdentity'

/**
 * 「来源不再提供某些品种」通知的两语句表：事件由 market-watch 声明，句子归本能力 i18n。
 */
export const sourceSymbolRefusedNotificationCopy = Object.freeze({
  'zh-CN': {
    [notificationEventTitleKey(IDS.sourceSymbolRefused)]: '{sourceName} 不再提供 {symbols}',
    [notificationEventBodyKey(IDS.sourceSymbolRefused)]: '{sourceName} 把这几个品种列为「不受支持」：{symbols}。这部分数据会一直是空白，重试不会恢复；续费套餐、换品种或换源后自动恢复。',
    [notificationEventReasonKey(IDS.sourceSymbolRefused)]: '供应商以「品种不受支持」拒绝请求；这是永久状态，不是这一次没读到。'
  },
  'en-US': {
    [notificationEventTitleKey(IDS.sourceSymbolRefused)]: '{sourceName} no longer carries {symbols}',
    [notificationEventBodyKey(IDS.sourceSymbolRefused)]: '{sourceName} lists these instruments as unsupported: {symbols}. That data stays blank, and retrying will not restore it; a different plan, instrument, or source will.',
    [notificationEventReasonKey(IDS.sourceSymbolRefused)]: 'The provider refused the request as an unsupported instrument — a permanent state, not a one-off read failure.'
  }
} as const)
