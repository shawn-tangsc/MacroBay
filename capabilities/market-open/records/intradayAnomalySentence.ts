/**
 * 酉鸡 · 盘中异动触发事实固定句（读侧生成；不写内部规则编号 / 读数键 / 来源 id / 阈值数字）。
 *
 * 与产品 §18.8 的读者面例句同一口径：
 * - 价格 R1：1 小时涨跌幅度明显大于平时；
 * - 关键位 R2：1 小时收在 X 以上 / 以下（含收价）；
 * - 数据 R3：HH:mm 事件发布：实际 …，共识 …（一级、actual ≠ consensus）；
 * - 仓位 R5：各分位进入近期最高 / 最低 5% 区间；爆仓到近期最高区间。
 */
import type { IntradayAnomaly } from '../contracts/verdictRecord'

type Lang = 'zh-CN' | 'en-US'

const PERCENTILE_LABEL: Readonly<Record<Lang, Readonly<Record<string, string>>>> = {
  'zh-CN': {
    fundingRatePercentile: '资金费率',
    openInterestChange4hPercentile: '合约未平仓量 4 小时增速',
    openInterestChange24hPercentile: '合约未平仓量 24 小时增速',
    ratioTopPositionsPercentile: '大户多空比'
  },
  'en-US': {
    fundingRatePercentile: 'funding rate',
    openInterestChange4hPercentile: 'open interest 4-hour growth',
    openInterestChange24hPercentile: 'open interest 24-hour growth',
    ratioTopPositionsPercentile: 'top-trader long/short ratio'
  }
}
const PERCENTILE_ORDER = Object.freeze([
  'fundingRatePercentile',
  'openInterestChange4hPercentile',
  'openInterestChange24hPercentile',
  'ratioTopPositionsPercentile'
] as const)
const HIGH_PERCENTILE = 95
const LOW_PERCENTILE = 5

function formatPrice(value: number, language: Lang): string {
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    return String(value)
  }
}

function formatPercent(value: number, language: Lang): string {
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value)
  } catch {
    return String(value)
  }
}

function formatUsd(value: number, language: Lang): string {
  const digits = value >= 1000 ? 0 : 2
  try {
    const formatted = new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
    return language === 'zh-CN' ? `${formatted} 美元` : `$${formatted}`
  } catch {
    return language === 'zh-CN' ? `${value} 美元` : `$${value}`
  }
}

function wallClock(iso: string | undefined, timeZone: string): string | undefined {
  if (iso === undefined) return undefined
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return undefined
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(ms))
    const hour = parts.find((part) => part.type === 'hour')?.value ?? ''
    const minute = parts.find((part) => part.type === 'minute')?.value ?? ''
    return hour === '' || minute === '' ? undefined : `${hour}:${minute}`
  } catch {
    return undefined
  }
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** 进度分位命中列表（R5 分位）。 */
export function percentileHitsOf(anomaly: Readonly<{ facts?: Readonly<Record<string, unknown>> }>): readonly Readonly<{ metric: string; value: number; side: 'high' | 'low' }>[] {
  const facts = anomaly.facts ?? {}
  const hits: Array<{ metric: string; value: number; side: 'high' | 'low' }> = []
  for (const metric of PERCENTILE_ORDER) {
    const value = asNumber(facts[metric])
    if (value === undefined) continue
    if (value >= HIGH_PERCENTILE) hits.push({ metric, value, side: 'high' })
    else if (value <= LOW_PERCENTILE) hits.push({ metric, value, side: 'low' })
  }
  return hits
}

/** 单条异动的人类可读触发句（通知与页面共用这一句；不含规则编号/内部键）。 */
export function intradayAnomalySentenceOf(
  anomaly: Pick<IntradayAnomaly, 'ruleId' | 'facts' | 'observedValue' | 'asset'>,
  language: Lang,
  timeZone: string
): string {
  const sentence = anomalySentenceCoreOf(anomaly, language, timeZone)
  if (anomaly.asset === 'market' || sentence === '') return sentence
  return `${anomaly.asset.toUpperCase()} ${sentence}`
}

function anomalySentenceCoreOf(
  anomaly: Pick<IntradayAnomaly, 'ruleId' | 'facts' | 'observedValue'>,
  language: Lang,
  timeZone: string
): string {
  const facts = anomaly.facts ?? {}
  if (anomaly.ruleId === 'R2') {
    const close = asNumber(facts.close) ?? anomaly.observedValue
    const level = asNumber(facts.level)
    const side = asString(facts.side) === 'below' ? 'below' : 'above'
    const closeText = close === undefined ? '—' : formatPrice(close, language)
    const levelText = level === undefined ? '—' : formatPrice(level, language)
    if (language === 'zh-CN') {
      return side === 'above'
        ? `1 小时收在 ${levelText} 以上，升破上方价位（收 ${closeText}）`
        : `1 小时收在 ${levelText} 以下，跌破下方价位（收 ${closeText}）`
    }
    return side === 'above'
      ? `1-hour close above ${levelText}, breaking the upper level (closed at ${closeText})`
      : `1-hour close below ${levelText}, breaking the lower level (closed at ${closeText})`
  }
  if (anomaly.ruleId === 'R1') {
    const returnPct = asNumber(facts.returnPct) ?? (anomaly.observedValue === undefined ? undefined : Math.abs(anomaly.observedValue) * 100)
    const direction = asString(facts.direction) === 'down' ? 'down' : 'up'
    const pct = returnPct === undefined ? '—' : formatPercent(Math.abs(returnPct), language)
    if (language === 'zh-CN') return `1 小时${direction === 'up' ? '涨' : '跌'}了 ${pct}%（幅度明显大于平时）`
    return `1-hour move ${direction === 'up' ? 'up' : 'down'} ${pct}% (well beyond the usual swing)`
  }
  if (anomaly.ruleId === 'R3') {
    const title = asString(facts.title) ?? (language === 'zh-CN' ? '重要数据' : 'a major release')
    const actual = asString(facts.actual) ?? '—'
    const consensus = asString(facts.consensus) ?? '—'
    const time = wallClock(asString(facts.scheduledAt) ?? asString(facts.publishedAt), timeZone)
    if (language === 'zh-CN') {
      return `${time === undefined ? '' : `${time} `}${title} 发布：实际 ${actual}，共识 ${consensus}`
    }
    return `${time === undefined ? '' : `${time} `}${title} released: actual ${actual}, consensus ${consensus}`
  }
  if (anomaly.ruleId === 'R5') {
    const sampleCount = asNumber(facts.liquidationSampleCount)
    if (sampleCount !== undefined) {
      const total = asNumber(facts.liquidationTotalUsd) ?? anomaly.observedValue
      const totalText = total === undefined ? '—' : formatUsd(total, language)
      return language === 'zh-CN'
        ? `1 小时爆仓到了近期最高区间（${totalText}）`
        : `1-hour liquidations reached the recent high range (${totalText})`
    }
    const hits = percentileHitsOf(anomaly)
    if (hits.length === 0) return language === 'zh-CN' ? '仓位读数到了近期极端区间' : 'positioning readings reached a recent extreme'
    const labels = PERCENTILE_LABEL[language]
    const topPercent = 100 - HIGH_PERCENTILE
    if (language === 'zh-CN') {
      return hits.map((hit) => `${labels[hit.metric] ?? hit.metric}到了近期${hit.side === 'high' ? '最高' : '最低'} ${hit.side === 'high' ? topPercent : LOW_PERCENTILE}% 区间`).join('；')
    }
    return hits.map((hit) => `${labels[hit.metric] ?? hit.metric} in the recent ${hit.side === 'high' ? 'top' : 'bottom'} ${hit.side === 'high' ? topPercent : LOW_PERCENTILE}% range`).join('; ')
  }
  return language === 'zh-CN' ? '盘中出现了需要复判的异动' : 'An intraday move needs a recheck'
}

/** 多条异动合并成最多 3 行触发事实（更多并进第三行）。 */
export function intradayAnomalyLinesOf(
  anomalies: readonly Pick<IntradayAnomaly, 'ruleId' | 'facts' | 'observedValue' | 'asset'>[],
  language: Lang,
  timeZone: string
): readonly string[] {
  const sentences = anomalies.map((anomaly) => intradayAnomalySentenceOf(anomaly, language, timeZone))
  if (sentences.length <= 3) return sentences
  return [
    ...sentences.slice(0, 2),
    sentences.slice(2).join(language === 'zh-CN' ? '；' : '; ')
  ]
}
