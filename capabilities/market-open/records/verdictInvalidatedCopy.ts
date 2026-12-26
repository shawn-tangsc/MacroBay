/**
 * 酉鸡 · 判断失效推送文案（产品 §17.2「判断失效」样张，中英各一套，读侧生成不调模型）。
 *
 * 一条只讲一件事：标的（手动新版才写第 N 版）+ 原方向 + 触发时刻 + 失效句（条件短语 + 当时价格）
 * + 已不算数；不写解释段、有多确定、和上次比、免责声明。
 */
import type {
  InvalidationEvent,
  InstrumentVerdict,
  RecordRevision,
  VerdictDirection
} from '../contracts/verdictRecord'
import { conditionTriggerPhraseOf } from '../contracts/conditionSentence'

type Lang = 'zh-CN' | 'en-US'

export type VerdictInvalidatedPushCopy = Readonly<{
  'zh-CN': Readonly<{ title: string; body: string; reason: string }>
  'en-US': Readonly<{ title: string; body: string; reason: string }>
}>

const DIRECTION_LABEL: Readonly<Record<Lang, Readonly<Record<VerdictDirection, string>>>> = {
  'zh-CN': { bullish: '看涨', bearish: '看跌', range: '震荡', 'no-call': '今天不判断' },
  'en-US': { bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', 'no-call': 'No call today' }
}

function formatPrice(value: number, language: Lang): string {
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    return String(value)
  }
}

/** 读者时区的 `MM-DD HH:mm`。 */
function wallTime(iso: string, timeZone: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(ms))
    const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? ''
    return `${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
  } catch {
    return iso
  }
}

export function verdictInvalidatedPushCopyOf(input: Readonly<{
  revision: RecordRevision
  instrument: InstrumentVerdict
  event: InvalidationEvent
  timeZone: string
}>): VerdictInvalidatedPushCopy {
  const { revision, instrument, event, timeZone } = input
  const main24h = instrument.horizons.find((horizon) => horizon.horizon === '24h')
  const resolved = main24h?.invalidation[event.conditionIndex]
  const direction = main24h?.direction ?? 'no-call'
  const symbol = instrument.instrument === 'btc' ? 'BTC' : 'ETH'
  const levels = {
    above: instrument.keyLevels.above === null ? null : { price: instrument.keyLevels.above.price },
    below: instrument.keyLevels.below === null ? null : { price: instrument.keyLevels.below.price },
    startPrice: instrument.startPrice
  }
  const closeConfirmed = event.confirmation === '1h-close' || event.confirmation === 'utc-day-close'
  const value = (language: Lang): string => formatPrice(event.observedValue, language)
  const observed = (language: Lang): string =>
    closeConfirmed
      ? (language === 'zh-CN' ? `收 ${value(language)}` : `closed at ${value(language)}`)
      : (language === 'zh-CN' ? `当时 ${value(language)}` : `at ${value(language)}`)
  const phrase = (language: Lang): string => resolved === undefined
    ? (language === 'zh-CN' ? '触发失效条件' : 'invalidation condition met')
    : conditionTriggerPhraseOf(resolved, levels, language)
  const time = wallTime(event.triggeredAt, timeZone)
  const versionZh = revision.version > 1 ? `第 ${revision.version} 版 ` : ' '
  const versionEn = revision.version > 1 ? `Version ${revision.version} ` : ''
  const dirLabel = (language: Lang): string => DIRECTION_LABEL[language][direction]

  return Object.freeze({
    'zh-CN': Object.freeze({
      title: '🐔 酉鸡 · 判断失效',
      body: `${symbol} 的${versionZh}24 小时判断（${dirLabel('zh-CN')}）已不算数：${time} ${phrase('zh-CN')}（${observed('zh-CN')}）。`,
      reason: '你打开了酉鸡判断失效提醒。'
    }),
    'en-US': Object.freeze({
      title: '🐔 Rooster · Call invalidated',
      body: `${symbol}'s ${versionEn}24-hour call (${dirLabel('en-US')}) no longer counts: ${time} ${phrase('en-US')} (${observed('en-US')}).`,
      reason: 'You turned on Rooster invalidation alerts.'
    })
  })
}
