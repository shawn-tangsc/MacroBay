import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

import type { PositioningTriggerHit } from '../analysis/positioningTriggerEvaluation'
import { withDogSignalBadge } from '../i18n/dogSignalTitle'

type Rendered = NotificationContentByLanguage

function pct(value: number, digits = 2): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`
}

function reach(value: number, digits = 2): string {
  return Math.abs(value).toFixed(digits)
}

const TRIGGER_TITLE_TABLE = Object.freeze({
  'crowd-buildup': Object.freeze({
    'zh-CN': Object.freeze({ long: '多头拥挤', short: '空头拥挤' }),
    'en-US': Object.freeze({ long: 'Crowding building (longs)', short: 'Crowding building (shorts)' })
  }),
  'liq-band-near': Object.freeze({ 'zh-CN': '临近强平带', 'en-US': 'Liquidation band nearby' }),
  'funding-pre-settlement': Object.freeze({ 'zh-CN': '结算前预估费率', 'en-US': 'Pre-settlement funding' }),
  'new-long': Object.freeze({ 'zh-CN': '新多进场', 'en-US': 'New longs entering' }),
  'new-short': Object.freeze({ 'zh-CN': '新空在堆', 'en-US': 'New shorts building' }),
  'short-covering': Object.freeze({ 'zh-CN': '空头回补', 'en-US': 'Short covering' }),
  divergence: Object.freeze({ 'zh-CN': '大户与散户背离', 'en-US': 'Smart money vs crowd divergence' }),
  'oi-flush': Object.freeze({ 'zh-CN': '确认 / 记录｜多头被清', 'en-US': 'Confirmed / recorded · longs flushed' }),
  'funding-sign-flip': Object.freeze({ 'zh-CN': '确认 / 记录｜费率符号反转', 'en-US': 'Confirmed / recorded · funding sign flip' }),
  daily: Object.freeze({ 'zh-CN': '日常读数', 'en-US': 'Daily reading' }),
  'data-gap': Object.freeze({ 'zh-CN': '数据缺口', 'en-US': 'Data gap' })
} as const)

/** 触发名的中英两份在同一张表里：标题、正文与信号标签都按语言从这里取。 */
export function triggerTitleOf(hit: PositioningTriggerHit, language: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  const entry = TRIGGER_TITLE_TABLE[hit.triggerType] as Readonly<Record<'zh-CN' | 'en-US', string | Readonly<{ long: string; short: string }>>> | undefined
  if (entry === undefined) return hit.triggerType
  const value = entry[language]
  return typeof value === 'string' ? value : value[hit.side === 'short' ? 'short' : 'long']
}

/** 一条命中 → 两种语言的成品标题 / 正文 / 理由（来源文案在能力侧，平台只挑语言）。 */
export function renderPositioningTrigger(hit: PositioningTriggerHit): Rendered {
  const value = hit.values
  const asset = hit.asset
  let zhBody: string
  let enBody: string
  switch (hit.triggerType) {
    case 'crowd-buildup':
      zhBody = `OI 4h ${pct(value.openInterestChange4hPct ?? 0)}（分位 ${reach(value.openInterestChange4hPercentile ?? 0, 0)}）、费率 ${pct(value.fundingRatePct ?? 0, 4)}/8h、大户持仓比 ${reach(value.longShortRatioTopPosition ?? 0, 2)}（分位 ${reach(value.longShortRatioTopPositionPercentile ?? 0, 0)}）——别追${hit.side === 'short' ? '空' : '多'}。`
      enBody = `4h OI ${pct(value.openInterestChange4hPct ?? 0)}, funding ${pct(value.fundingRatePct ?? 0, 4)}/8h, top-trader position ratio ${reach(value.longShortRatioTopPosition ?? 0, 2)} — do not chase ${hit.side === 'short' ? 'shorts' : 'longs'}.`
      break
    case 'liq-band-near':
      zhBody = `最近强平带距现价 ${reach(value.distancePct ?? 0)}%、带厚占当轮清算档 ${reach(value.thicknessShare ?? 0, 0)}%（估算 · 非交易所强平数据）——别接飞刀。`
      enBody = `Nearest liquidation band is ${reach(value.distancePct ?? 0)}% from price and ${reach(value.thicknessShare ?? 0, 0)}% of this window's estimated notional (estimate, not exchange liquidation data) — do not catch the falling knife.`
      break
    case 'funding-pre-settlement': {
      const settlementAt = hit.observedAt
      zhBody = `${settlementAt} 结算预估 ${pct(value.estimatedFundingRatePct ?? 0, 4)}/8h，上次结算 ${pct(value.previousFundingRatePct ?? 0, 4)}/8h——别站在付钱的那边。`
      enBody = `Estimated funding at the ${settlementAt} settlement is ${pct(value.estimatedFundingRatePct ?? 0, 4)}/8h versus ${pct(value.previousFundingRatePct ?? 0, 4)}/8h last time — avoid the side paying.`
      break
    }
    case 'new-long':
    case 'new-short':
    case 'short-covering':
      zhBody = `价格 4h ${pct(value.priceReturn4hPct ?? 0)}、OI 4h ${pct(value.openInterestChange4hPct ?? 0)}——${triggerTitleOf(hit)}。`
      enBody = `Price 4h ${pct(value.priceReturn4hPct ?? 0)} with 4h OI ${pct(value.openInterestChange4hPct ?? 0)} — ${triggerTitleOf(hit, 'en-US')}.`
      break
    case 'divergence':
      zhBody = `大户持仓比 1h ${pct(value.topPositionsChangePct ?? 0)}、全账户比 ${pct(value.allAccountsChangePct ?? 0)}——大户与散户方向相反。`
      enBody = `Top-trader position ratio 1h ${pct(value.topPositionsChangePct ?? 0)} versus all-account ratio ${pct(value.allAccountsChangePct ?? 0)} — large traders and the crowd are moving in opposite directions.`
      break
    default:
      zhBody = '规则命中，且读数达到这条规则的阈值。'
      enBody = 'A rule matched and its reading reached the threshold.'
  }
  return withDogSignalBadge(Object.freeze({
    'zh-CN': Object.freeze({
      title: `${asset} 永续 · ${triggerTitleOf(hit)}`,
      body: zhBody,
      reason: '规则命中，且读数达到这条规则的阈值。'
    }),
    'en-US': Object.freeze({
      title: `${asset} perpetual · ${triggerTitleOf(hit, 'en-US')}`,
      body: enBody,
      reason: 'A rule matched and its reading reached the threshold.'
    })
  }))
}

