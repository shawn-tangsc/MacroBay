import {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '@platform/notifications/contracts/platformNotificationEvents'

import { FUNDS_LEDGER_NOTIFICATION_EVENT_IDS as IDS } from '../contracts/fundsLedgerIdentity'

/**
 * 资金面读数变化两条通知（R42）的两语兜底句：键由能力事件 id 机械生成，与产品
 * `desktop/shared/i18n/text/notifications.ts` 原句逐字同值；句子归本能力 i18n。
 *
 * 成品句由源头拼（改数那条必须同时给出旧值与新值），这里只服务没有成品句时的回退。
 */
export const capitalFlowNotificationCopy = Object.freeze({
  'zh-CN': Object.freeze({
    [notificationEventTitleKey(IDS.capitalFlowEtfUpdated)]: 'ETF 资金流 · {asset}',
    [notificationEventBodyKey(IDS.capitalFlowEtfUpdated, 'arrived')]: '{day} {direction} {amount}',
    [notificationEventBodyKey(IDS.capitalFlowEtfUpdated, 'revised')]: '{day} 从 {previousDirection} {previousAmount} 改为 {direction} {amount}',
    [notificationEventReasonKey(IDS.capitalFlowEtfUpdated)]: 'ETF 资金流的读数变了：新的一天，或你已经看过的那一天被修订。',
    [notificationEventTitleKey(IDS.capitalFlowStablecoinUpdated)]: '稳定币总供给更新',
    [notificationEventBodyKey(IDS.capitalFlowStablecoinUpdated)]: '总供给 {amount}，一日{direction} {change}',
    [notificationEventReasonKey(IDS.capitalFlowStablecoinUpdated)]: '稳定币总供给的读数变了；同一天只提醒一次。'
  }),
  'en-US': Object.freeze({
    [notificationEventTitleKey(IDS.capitalFlowEtfUpdated)]: 'ETF flows · {asset}',
    [notificationEventBodyKey(IDS.capitalFlowEtfUpdated, 'arrived')]: '{day} {direction} {amount}',
    [notificationEventBodyKey(IDS.capitalFlowEtfUpdated, 'revised')]: '{day} changed from {previousDirection} {previousAmount} to {direction} {amount}',
    [notificationEventReasonKey(IDS.capitalFlowEtfUpdated)]: 'The ETF flow reading changed: a new day, or a day you had already seen was revised.',
    [notificationEventTitleKey(IDS.capitalFlowStablecoinUpdated)]: 'Stablecoin supply updated',
    [notificationEventBodyKey(IDS.capitalFlowStablecoinUpdated)]: 'Total supply {amount}, one-day {direction} {change}',
    [notificationEventReasonKey(IDS.capitalFlowStablecoinUpdated)]: 'The stablecoin total supply changed; at most one notice a day.'
  })
})
