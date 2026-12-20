import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'
import { formatNotificationNumber } from '@platform/notifications/contracts/notificationNumberFormat'
import {
  renderSignalSentence,
  type SignalNotificationLanguageSheets
} from '@platform/notifications/contracts/signalNotificationSentence'
import { formatShellCompactInstant } from '@platform/ui/time/shellTimeFormat'

/**
 * 费率符号反转这条信号的成品句子（契约 v2.56「源头拼成品」）：话由产出信号的能力说，
 * 平台只按读者语言挑一份转发。
 *
 * 正负号在模板里是字面量、数字由格式化器只出量——符号只有一个主人，不会印成 `−−0.000422%`。
 */
export type FundingSignFlipNotificationVariant =
  | 'fundingTurnedPositive'
  | 'fundingTurnedNegative'

export const fundingSignFlipNotificationSentences: SignalNotificationLanguageSheets<FundingSignFlipNotificationVariant> = Object.freeze({
  'zh-CN': Object.freeze({
    title: '{asset} {headline}',
    headline: Object.freeze({
      fundingTurnedPositive: '资金费率转正',
      fundingTurnedNegative: '资金费率转负'
    }),
    body: Object.freeze({
      fundingTurnedPositive: '前值 −{previousRate} → 现值 +{rate}（{settledAt} 结算）；费率由负转正，多头开始向空头付费',
      fundingTurnedNegative: '前值 +{previousRate} → 现值 −{rate}（{settledAt} 结算）；费率由正转负，空头开始向多头付费'
    }),
    reason: '规则命中，且读数达到这条规则的阈值。'
  }),
  'en-US': Object.freeze({
    title: '{asset} {headline}',
    headline: Object.freeze({
      fundingTurnedPositive: 'funding turned positive',
      fundingTurnedNegative: 'funding turned negative'
    }),
    body: Object.freeze({
      fundingTurnedPositive: '−{previousRate} → +{rate} at the {settledAt} settlement; funding turned positive, so longs now pay shorts',
      fundingTurnedNegative: '+{previousRate} → −{rate} at the {settledAt} settlement; funding turned negative, so shorts now pay longs'
    }),
    reason: 'A rule matched and the reading reached its threshold.'
  })
})

export type FundingSignFlipSentenceInput = Readonly<{
  /** 读者认得的符号：`BTC` / `ETH`。 */
  asset: string
  /** 翻转后的费率（带符号，百分数）。 */
  ratePct: number
  /** 翻转前的费率（带符号，百分数）。 */
  previousRatePct: number
  /** 规则判定的方向：`1` 转正、`-1` 转负。不按读数现猜。 */
  turnedSign: number
  /** 吸附后的 8 小时结算边界（canonical UTC）。 */
  settledAt: string
  /** 读者时区：结算时刻按它显示，与卡上看到的一致。 */
  timeZone: string
}>

/**
 * 费率符号反转的成品句子。
 *
 * 三处不能省：
 * - **方向来自规则**（`turnedSign`），并与读数符号互相核对：两者不一致说明规则自己矛盾，宁可不发；
 * - **数字只出量**，正负号是模板里的字面量——格式化器再补号会印成 `−−0.000422%`；
 * - **结算时刻用吸附后的边界**（`settledAt`），按读者时区显示；用报送的毫秒会每一轮都不同。
 *
 * 拼不出（数字不是有限数、方向与符号不一致、时刻读不出来、数字格式化器印不出）就返回
 * `undefined`，由调用点放弃这次提交——`copy-missing` 是「源头没拼完」，不是平台的降级动作。
 */
export function renderFundingSignFlipSentence(
  input: FundingSignFlipSentenceInput
): NotificationContentByLanguage | undefined {
  if (!Number.isFinite(input.ratePct) || !Number.isFinite(input.previousRatePct)) return undefined
  if (input.turnedSign !== 1 && input.turnedSign !== -1) return undefined
  // 规则说转正，费率就该是正的；前值就该在另一侧。任一不符都不是「一次翻转」，不拼。
  if (Math.sign(input.ratePct) !== input.turnedSign) return undefined
  if (Math.sign(input.previousRatePct) !== -input.turnedSign) return undefined
  if (!isCanonicalInstant(input.settledAt)) return undefined
  const variant: FundingSignFlipNotificationVariant = input.turnedSign === 1 ? 'fundingTurnedPositive' : 'fundingTurnedNegative'
  return renderSignalSentence(fundingSignFlipNotificationSentences, { asset: input.asset, variant }, (language): Record<string, string | null> => {
    // 四位有效数字：这些读数常在 0.0075% 量级，默认一位小数会印成 0.0%，正文等于没写。
    return {
      previousRate: formatNotificationNumber({ number: input.previousRatePct, kind: 'pct' }, language, { significantDigits: 4 }),
      rate: formatNotificationNumber({ number: input.ratePct, kind: 'pct' }, language, { significantDigits: 4 }),
      settledAt: formatShellCompactInstant(input.settledAt, { timeZone: input.timeZone, locale: language })
    }
  })
}

/** canonical UTC 毫秒时刻；读不出来就不拼，绝不用原始字符串顶上。 */
function isCanonicalInstant(value: string): boolean {
  if (typeof value !== 'string') return false
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value
}
