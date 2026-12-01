import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'
import { formatNotificationNumber } from '@platform/notifications/contracts/notificationNumberFormat'
import { formatShellCompactInstant } from '@platform/ui/time/shellTimeFormat'

import {
  signalNotificationSentences,
  type SignalNotificationVariant
} from '../../../contracts/signalNotificationSentences'
import { thresholdMultiple } from './signalNotificationCopy'
import {
  composeBothLanguages,
  fillTemplate,
  type SentenceLanguage
} from './notificationSentenceTemplate'

/**
 * 源头拼信号通知的成品句子（契约 v2.56）：平台只按读者语言挑一份，不拼、不改。
 *
 * 两条边界：
 * - **拼不出就不提交**。任何一格缺失（数字不是有限数、阈值算不出来）返回 `undefined`，
 *   由调用点放弃这次提交——`copy-missing` 是「源头没拼完」，不是平台的降级动作；
 * - **中英各一份**，同一批事实、两种说法。只给一份就会把语言钉死在提交那一刻。
 *
 * 数字格式化仍走平台那一个实现（`formatNotificationNumber`）：读数、阈值、倍数怎么舍入不该
 * 在这里长出第二套，否则同一条信号在中心与手机上的读法会不一样。
 *
 * 结构化读数的真源在信号表，不在通知记录里：这里拼出来的句子只回答「当时我们对读者说了什么」，
 * 将来详情页要读数请回源里取，**不要反解析这些句子**。
 */

function compose(
  input: Readonly<{ asset: string; variant: SignalNotificationVariant }>,
  bodyValues: (language: SentenceLanguage) => Readonly<Record<string, string | null>>
): NotificationContentByLanguage | undefined {
  return composeBothLanguages((language) => {
    const sheet = signalNotificationSentences[language]
    const title = fillTemplate(sheet.title, { asset: input.asset, headline: sheet.headline[input.variant] })
    const body = fillTemplate(sheet.body[input.variant], bodyValues(language))
    if (title === undefined || body === undefined) return undefined
    return { title, body, reason: sheet.reason }
  })
}

export type EtfFlowAnomalySentenceInput = Readonly<{
  /** 读者认得的符号：`BTC` / `ETH`。 */
  asset: string
  /** 符号已经翻成词：同一条规则判双向，流出与流入是两句话（2026-11-28）。 */
  direction: 'inflow' | 'outflow'
  /** 三日累计净流的**绝对值**：方向由「净流入 / 净流出」这个词承担，格式化只出绝对值。 */
  flowUsd: number
  /** 倍数门槛换算出的金额（基线 × 2.5），不是另算一遍的数。 */
  thresholdUsd: number
  /** 三日累计判到的那一天（`YYYY-MM-DD`）：读者要知道「截至哪天收盘」。 */
  asOfDate: string
  aggravated: boolean
}>

export function renderEtfFlowAnomalySentence(
  input: EtfFlowAnomalySentenceInput
): NotificationContentByLanguage | undefined {
  if (!Number.isFinite(input.flowUsd) || !Number.isFinite(input.thresholdUsd)) return undefined
  // 零既不是流入也不是流出，负的绝对值说明调用方把符号带错了：两种都拼不出真话。
  if (input.flowUsd <= 0 || input.thresholdUsd <= 0) return undefined
  // 「截至哪天」是这条提醒的一半事实：缺了它，读者分不清半天数与定稿数。日期坏掉就不发。
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.asOfDate)) return undefined
  const asOf = input.asOfDate.slice(5)
  const variant: SignalNotificationVariant = input.direction === 'inflow'
    ? (input.aggravated ? 'etfInflowAggravated' : 'etfInflow')
    : (input.aggravated ? 'etfOutflowAggravated' : 'etfOutflow')
  return compose({ asset: input.asset, variant }, (language): Record<string, string | null> => {
    const amount = formatNotificationNumber({ number: input.flowUsd, kind: 'usd' }, language)
    if (!input.aggravated) {
      return { amount, asOf, threshold: formatNotificationNumber({ number: input.thresholdUsd, kind: 'usd' }, language) }
    }
    const multiple = thresholdMultiple(input.flowUsd, input.thresholdUsd)
    return { amount, asOf, multiple: formatNotificationNumber({ number: multiple, kind: 'multiple' }, language) }
  })
}

export type OpenInterestSentenceInput = Readonly<{
  asset: string
  /** 这个桶里的跌幅（负数）。 */
  dropPct: number
  /** 成交放大倍数。 */
  volumeMultiple: number
  /** 这个桶的持仓名义额。 */
  notionalUsd: number
  /** 规则常量：常规阈值或强阈值，二选一。 */
  thresholdPct: number
  /** 哪一边被清：词与句子都跟着它分叉，读者就不会把两头做反。 */
  direction: 'long' | 'short'
  /** 空头那条的带符号涨幅（正数）；多头那条不用。 */
  pricePct?: number
  aggravated: boolean
}>

export function renderOpenInterestSentence(
  input: OpenInterestSentenceInput
): NotificationContentByLanguage | undefined {
  const finite = [input.dropPct, input.volumeMultiple, input.notionalUsd, input.thresholdPct]
  if (!finite.every((value) => Number.isFinite(value))) return undefined
  // 空头那条的正文写「涨了多少」：缺这个数就不发，绝不拿跌幅顶替。
  // 数字格式化只出绝对值、正负号由词承担，所以**符号必须在这里判**：把 -1.8 喂进来会印成
  // 「涨 1.8%」，一句话把读者送到反方向去。方向错了就拼不出句子，由调用点放弃这次提交。
  if (input.direction === 'short' && !(Number.isFinite(input.pricePct) && input.pricePct! > 0)) return undefined
  const short = input.direction === 'short'
  const variant: SignalNotificationVariant = short
    ? (input.aggravated ? 'oiShortAggravated' : 'oiShort')
    : (input.aggravated ? 'oiLongAggravated' : 'oiLong')
  return compose({ asset: input.asset, variant }, (language): Record<string, string | null> => {
    const dropPct = formatNotificationNumber({ number: input.dropPct, kind: 'pct' }, language)
    const thresholdPct = formatNotificationNumber({ number: input.thresholdPct, kind: 'pct' }, language)
    const pricePct = short ? formatNotificationNumber({ number: input.pricePct!, kind: 'pct' }, language) : dropPct
    return {
      dropPct,
      pricePct,
      ...(input.aggravated ? { strongPct: thresholdPct } : { thresholdPct }),
      multiple: formatNotificationNumber({ number: input.volumeMultiple, kind: 'multiple' }, language),
      notional: formatNotificationNumber({ number: input.notionalUsd, kind: 'usd' }, language)
    }
  })
}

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
  const variant: SignalNotificationVariant = input.turnedSign === 1 ? 'fundingTurnedPositive' : 'fundingTurnedNegative'
  return compose({ asset: input.asset, variant }, (language): Record<string, string | null> => {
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
