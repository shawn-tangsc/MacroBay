/** 事件交易 · 渲染层展示文案（币/美股、动作、投入档、置信度、止损句、市场隐含句）。 */
import type { TradeCondition } from '../../contracts/tradeCondition'
import type {
  EventTradeAction, EventTradeAllocation, EventTradeConfidence, EventTradeInstrumentKind, MarketImplied, ReviewOutcome
} from '../../contracts/eventTradeRecords'
import type { EventTradeInstrument } from '../../contracts/assetConfig'

export function instrumentLabel(instrument: EventTradeInstrument, kind: EventTradeInstrumentKind): string {
  if (instrument === 'btc') return kind === 'crypto-perp' ? 'BTC 永续' : 'BTC 现货'
  if (instrument === 'eth') return kind === 'crypto-perp' ? 'ETH 永续' : 'ETH 现货'
  return `${instrument} 美股`
}

export function actionVerb(action: EventTradeAction): string {
  return action === 'buy' ? '买入开多' : '卖出开空'
}

export function actionLine(action: EventTradeAction, instrument: EventTradeInstrument, kind: EventTradeInstrumentKind): string {
  return `${actionVerb(action)} · ${instrumentLabel(instrument, kind)}`
}

export function allocationLabel(allocation: EventTradeAllocation): string {
  return allocation === 'less' ? '少' : allocation === 'more' ? '多' : '照常'
}

export function confidenceLabel(confidence: EventTradeConfidence): string {
  return confidence === 'high' ? '高' : confidence === 'low' ? '低' : '中'
}

export function outcomeLabel(outcome: ReviewOutcome): string {
  if (outcome === 'hit') return '命中'
  if (outcome === 'miss') return '未命中'
  if (outcome === 'stopped') return '已止损'
  return '没核对成'
}

export function outcomeChipClass(outcome: ReviewOutcome): string {
  if (outcome === 'hit') return 'chip ok'
  if (outcome === 'miss') return 'chip bad'
  return 'chip'
}

const LEVEL_REF_LABEL: Readonly<Record<string, string>> = {
  'start-price': '起点价',
  '24h-high': '24 小时高点',
  '24h-low': '24 小时低点',
  '7d-high': '7 日高点',
  '7d-low': '7 日低点'
}

export function stopConditionLine(condition: TradeCondition, kind?: EventTradeInstrumentKind): string {
  if (condition.kind === 'price') {
    const fallbackKind: EventTradeInstrumentKind = condition.instrument === 'btc' || condition.instrument === 'eth' ? 'crypto-spot' : 'us-equity'
    const label = instrumentLabel(condition.instrument, kind ?? fallbackKind)
    const level = LEVEL_REF_LABEL[condition.levelRef] ?? condition.levelRef
    const confirmation = condition.confirmation ?? 'quote'
    if (confirmation === '1h-close') {
      return `${label} 1 小时收在${level}${condition.comparator === 'above' ? '以上' : '以下'}（60 分钟窗口）`
    }
    if (confirmation === 'utc-day-close') {
      return `${label} UTC 日线收在${level}${condition.comparator === 'above' ? '以上' : '以下'}（60 分钟窗口）`
    }
    const side = condition.comparator === 'above' ? '高于' : '低于'
    return `${label} 价格${side}${level}（60 分钟窗口）`
  }
  if (condition.kind === 'reading-level') {
    return `${condition.reading} ${condition.comparator === 'above' ? '高于' : '低于'} ${condition.level}（60 分钟窗口）`
  }
  return `${condition.reading} 变化${condition.comparator === 'above' ? '高于' : '低于'} ${condition.delta}（60 分钟窗口）`
}

export function stopSummary(stops: readonly TradeCondition[], max = 1, kind?: EventTradeInstrumentKind): readonly string[] {
  const shown = stops.slice(0, max).map((condition) => stopConditionLine(condition, kind))
  if (stops.length > max) shown.push(`还有 ${stops.length - max} 条`)
  return shown
}

export function marketImpliedText(implied: MarketImplied): string {
  if (implied.state === 'none') return '本事件没有市场盘口（仅 FOMC 与四类宏观盘口有，单列）'
  if (implied.state === 'unavailable') return `拿不到（${implied.reason}）`
  if (implied.kind === 'outcome-probability') {
    return implied.probability === undefined
      ? `拿不到桶概率（${implied.market} · ${implied.outcome}）`
      : `${implied.market} · ${implied.outcome} ${implied.probability.toFixed(1)}%（采样 ${implied.sampledAt}）`
  }
  const value = implied.consensusValue === undefined ? '拿不到' : `${implied.consensusValue}${implied.unit ?? ''}`
  return `${implied.market} 共识 ${value}（采样 ${implied.sampledAt}）`
}

const POLICY_OUTCOME_LABEL: Readonly<Record<string, string>> = {
  'no-change': '维持',
  'hike-25': '加息 25bp',
  'hike-50-plus': '加息 50bp 或更多',
  'cut-25': '降息 25bp',
  'cut-50-plus': '降息 50bp 或更多'
}

export function policyOutcomeLabel(outcome: string): string {
  return POLICY_OUTCOME_LABEL[outcome] ?? outcome
}
