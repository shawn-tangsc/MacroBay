import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'
import { formatNotificationNumber } from '@platform/notifications/contracts/notificationNumberFormat'
import {
  renderSignalSentence,
  type SignalNotificationLanguageSheets
} from '@platform/notifications/contracts/signalNotificationSentence'
import { thresholdMultiple } from '@platform/notifications/contracts/signalNotificationCopy'

/**
 * ETF 资金流异常这条信号的成品句子（契约 v2.56「源头拼成品」）：话由产出信号的能力说，
 * 平台只按读者语言挑一份转发。
 *
 * 骨架里的槽名是固定的：
 * - 标题 `{asset} {headline}`：资产在前，读者可能同时在盯几个资产；
 * - 正文四个变体：规则 × 档位，模板里不写任何阈值（阈值由源头从规则常量填）；
 *   两个变体带 `{asOf}`——三日累计判的是**定稿的那一天**，不写明读者就分不清「半天数」和
 *   「定稿数」（2026-11-06 的原话：3.7 亿和 7.7 亿，不知道哪个算数）。
 *   措辞是「交易日」不是「收盘」：ETF 日流按美股交易日算，读者时区不一定是美国，
 *   写「收盘」会被读成本地收盘，反而多一层误解。
 */
export type EtfFlowNotificationVariant =
  | 'etfOutflow'
  | 'etfOutflowAggravated'
  /** 同一条 ETF 规则判双向（2026-11-28）：流入是另一个方向，不是同一句话换个符号。 */
  | 'etfInflow'
  | 'etfInflowAggravated'

export const etfFlowNotificationSentences: SignalNotificationLanguageSheets<EtfFlowNotificationVariant> = Object.freeze({
  'zh-CN': Object.freeze({
    title: '{asset} {headline}',
    headline: Object.freeze({
      etfOutflow: 'ETF 连续净流出',
      etfOutflowAggravated: 'ETF 净流出加剧',
      etfInflow: 'ETF 连续净流入',
      etfInflowAggravated: 'ETF 净流入加剧'
    }),
    body: Object.freeze({
      etfOutflow: '净流出 {amount}，超过 {threshold}的阈值（截至 {asOf} 交易日）',
      etfOutflowAggravated: '净流出 {amount}，是阈值的 {multiple}（截至 {asOf} 交易日）',
      etfInflow: '净流入 {amount}，超过 {threshold}的阈值（截至 {asOf} 交易日）',
      etfInflowAggravated: '净流入 {amount}，是阈值的 {multiple}（截至 {asOf} 交易日）'
    }),
    reason: '规则命中，且读数达到这条规则的阈值。'
  }),
  'en-US': Object.freeze({
    title: '{asset} {headline}',
    headline: Object.freeze({
      etfOutflow: 'ETF outflows',
      etfOutflowAggravated: 'ETF outflows deepened',
      etfInflow: 'ETF inflows',
      etfInflowAggravated: 'ETF inflows deepened'
    }),
    body: Object.freeze({
      etfOutflow: '{amount} net outflow, past the {threshold} threshold (as of the {asOf} trading day)',
      etfOutflowAggravated: '{amount} net outflow, {multiple} the threshold (as of the {asOf} trading day)',
      etfInflow: '{amount} net inflow, past the {threshold} threshold (as of the {asOf} trading day)',
      etfInflowAggravated: '{amount} net inflow, {multiple} the threshold (as of the {asOf} trading day)'
    }),
    reason: 'A rule matched and the reading reached its threshold.'
  })
})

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
  const variant: EtfFlowNotificationVariant = input.direction === 'inflow'
    ? (input.aggravated ? 'etfInflowAggravated' : 'etfInflow')
    : (input.aggravated ? 'etfOutflowAggravated' : 'etfOutflow')
  return renderSignalSentence(etfFlowNotificationSentences, { asset: input.asset, variant }, (language): Record<string, string | null> => {
    const amount = formatNotificationNumber({ number: input.flowUsd, kind: 'usd' }, language)
    if (!input.aggravated) {
      return { amount, asOf, threshold: formatNotificationNumber({ number: input.thresholdUsd, kind: 'usd' }, language) }
    }
    const multiple = thresholdMultiple(input.flowUsd, input.thresholdUsd)
    return { amount, asOf, multiple: formatNotificationNumber({ number: multiple, kind: 'multiple' }, language) }
  })
}
