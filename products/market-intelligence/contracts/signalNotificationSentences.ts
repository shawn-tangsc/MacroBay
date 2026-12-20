/** 兼容转出（signals 机制批）：信号通知的领域骨架已回到各自产出信号的能力包
 * （ETF 资金流 → funds-ledger；持仓骤降 / 费率符号反转 → derivatives），这里只按旧形状把
 * 三张表合成一份给桌面文案表与旧路径用。到期随旧路径清理批删除。 */
import {
  etfFlowNotificationSentences,
  type EtfFlowNotificationVariant
} from '@capabilities/funds-ledger/browser'
import {
  fundingSignFlipNotificationSentences,
  openInterestNotificationSentences,
  type FundingSignFlipNotificationVariant,
  type OpenInterestNotificationVariant
} from '@capabilities/derivatives/browser'
import type { SignalNotificationLanguageSheet as GenericSignalNotificationLanguageSheet } from '@platform/notifications/contracts/signalNotificationSentence'

export type SignalNotificationVariant =
  | EtfFlowNotificationVariant
  | OpenInterestNotificationVariant
  | FundingSignFlipNotificationVariant

export type SignalNotificationLanguageSheet = GenericSignalNotificationLanguageSheet<SignalNotificationVariant>

function sheetsOf(language: 'zh-CN' | 'en-US'): SignalNotificationLanguageSheet {
  const etf = etfFlowNotificationSentences[language]
  const openInterest = openInterestNotificationSentences[language]
  const funding = fundingSignFlipNotificationSentences[language]
  return Object.freeze({
    title: etf.title,
    headline: Object.freeze({ ...etf.headline, ...openInterest.headline, ...funding.headline }),
    body: Object.freeze({ ...etf.body, ...openInterest.body, ...funding.body }),
    reason: etf.reason
  })
}

export const signalNotificationSentences: Readonly<
  Record<'zh-CN' | 'en-US', SignalNotificationLanguageSheet>
> = Object.freeze({
  'zh-CN': sheetsOf('zh-CN'),
  'en-US': sheetsOf('en-US')
})
