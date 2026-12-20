import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'
import { formatNotificationNumber } from '@platform/notifications/contracts/notificationNumberFormat'
import {
  renderSignalSentence,
  type SignalNotificationLanguageSheets
} from '@platform/notifications/contracts/signalNotificationSentence'

/**
 * 持仓骤降（爆仓代理）这条信号的成品句子（契约 v2.56「源头拼成品」）：话由产出信号的能力说，
 * 平台只按读者语言挑一份转发。
 *
 * 方向必须进标题：只说「持仓骤降」读者分不清谁被清，两个方向的动作是相反的。
 * 旧记录用过的两个变体（`oiDrop` / `oiDropAggravated`）保留在骨架里，只服务已落库的通知；
 * 新记录用按方向分的四个。
 */
export type OpenInterestNotificationVariant =
  /** 旧记录用过的两个变体：只服务已落库的通知，新记录用下面按方向分的四个。 */
  | 'oiDrop'
  | 'oiDropAggravated'
  | 'oiLong'
  | 'oiLongAggravated'
  | 'oiShort'
  | 'oiShortAggravated'

export const openInterestNotificationSentences: SignalNotificationLanguageSheets<OpenInterestNotificationVariant> = Object.freeze({
  'zh-CN': Object.freeze({
    title: '{asset} {headline}',
    headline: Object.freeze({
      oiDrop: '持仓骤降',
      oiDropAggravated: '持仓骤降加剧',
      oiLong: '多头爆仓',
      oiLongAggravated: '多头爆仓加剧',
      oiShort: '空头爆仓',
      oiShortAggravated: '空头爆仓加剧'
    }),
    body: Object.freeze({
      oiDrop: '15 分钟跌 {dropPct}（阈值 {thresholdPct}），成交放大 {multiple}，规模约 {notional}',
      oiDropAggravated: '15 分钟跌 {dropPct}（强阈值 {strongPct}），成交放大 {multiple}，规模约 {notional}',
      oiLong: '多头被强制平仓：15 分钟跌 {dropPct}（阈值 {thresholdPct}），成交放大 {multiple}，规模约 {notional}',
      oiLongAggravated: '多头被强制平仓：15 分钟跌 {dropPct}（强阈值 {strongPct}），成交放大 {multiple}，规模约 {notional}',
      oiShort: '空头被强制平仓：15 分钟涨 {pricePct}（阈值 {thresholdPct}），成交放大 {multiple}，规模约 {notional}',
      oiShortAggravated: '空头被强制平仓：15 分钟涨 {pricePct}（强阈值 {strongPct}），成交放大 {multiple}，规模约 {notional}'
    }),
    reason: '规则命中，且读数达到这条规则的阈值。'
  }),
  'en-US': Object.freeze({
    title: '{asset} {headline}',
    headline: Object.freeze({
      oiDrop: 'open interest dropped',
      oiDropAggravated: 'open interest fell further',
      oiLong: 'long liquidations',
      oiLongAggravated: 'long liquidations deepened',
      oiShort: 'short liquidations',
      oiShortAggravated: 'short liquidations deepened'
    }),
    body: Object.freeze({
      oiDrop: 'Down {dropPct} in 15 min (threshold {thresholdPct}), volume {multiple}, about {notional}',
      oiDropAggravated: 'Down {dropPct} in 15 min (strong threshold {strongPct}), volume {multiple}, about {notional}',
      oiLong: 'Longs forced out: down {dropPct} in 15 min (threshold {thresholdPct}), volume {multiple}, about {notional}',
      oiLongAggravated: 'Longs forced out: down {dropPct} in 15 min (strong threshold {strongPct}), volume {multiple}, about {notional}',
      oiShort: 'Shorts forced out: up {pricePct} in 15 min (threshold {thresholdPct}), volume {multiple}, about {notional}',
      oiShortAggravated: 'Shorts forced out: up {pricePct} in 15 min (strong threshold {strongPct}), volume {multiple}, about {notional}'
    }),
    reason: 'A rule matched and the reading reached its threshold.'
  })
})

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
  const variant: OpenInterestNotificationVariant = short
    ? (input.aggravated ? 'oiShortAggravated' : 'oiShort')
    : (input.aggravated ? 'oiLongAggravated' : 'oiLong')
  return renderSignalSentence(openInterestNotificationSentences, { asset: input.asset, variant }, (language): Record<string, string | null> => {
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
