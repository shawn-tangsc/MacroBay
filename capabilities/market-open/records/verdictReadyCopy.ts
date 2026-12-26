/**
 * 酉鸡 · 开盘定调推送文案（产品 §17.1–§17.3；中英各一套，读侧生成，不另调模型）。
 *
 * 全部来自该版已冻结 RecordRevision + 该版冻结快照（今日关注的丑牛一级日程）+ 上一版方向事实；
 * 不写解释段 / 出处明细 / 内部字段；缺数据按缺写、不补 0。
 */
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'

import type { DerivationSnapshot } from './dailyStrategyDerivation'
import { conditionSentenceOf } from '../contracts/conditionSentence'
import type { InstrumentVerdict, RecordRevision, VerdictDirection } from '../contracts/verdictRecord'
import { VERDICT_HORIZON_MS } from '../contracts/verdictRecord'

type Lang = 'zh-CN' | 'en-US'
const CALENDAR_METRICS = new Set([
  'scheduled-at', 'scheduled-date', 'event-name', 'importance', 'lifecycle-state',
  'actual', 'reader-entered-actual'
])

export type VerdictReadyPushCopy = Readonly<{
  'zh-CN': Readonly<{ title: string; body: string; reason: string }>
  'en-US': Readonly<{ title: string; body: string; reason: string }>
}>

const DIRECTION_LABEL: Readonly<Record<Lang, Readonly<Record<VerdictDirection, string>>>> = {
  'zh-CN': { bullish: '看涨', bearish: '看跌', range: '震荡', 'no-call': '今天不判断' },
  'en-US': { bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', 'no-call': 'No call today' }
}
const ALLOCATION_LABEL: Readonly<Record<Lang, Readonly<Record<'less' | 'normal' | 'more', string>>>> = {
  'zh-CN': { less: '少', normal: '照常', more: '多' },
  'en-US': { less: 'less', normal: 'as usual', more: 'more' }
}
const CONFIDENCE_LABEL: Readonly<Record<Lang, Readonly<Record<'high' | 'medium' | 'low', string>>>> = {
  'zh-CN': { high: '高', medium: '中', low: '低' },
  'en-US': { high: 'High', medium: 'Medium', low: 'Low' }
}
const NO_CALL_CODE_TEXT: Readonly<Record<Lang, Readonly<Record<string, string>>>> = {
  'zh-CN': { 'price-unavailable': '同源价读不到', 'price-history-unavailable': '历史 K 线不够', 'sigma-unavailable': '波动数据不够' },
  'en-US': { 'price-unavailable': 'price unavailable', 'price-history-unavailable': 'not enough price history', 'sigma-unavailable': 'not enough volatility data' }
}

function formatPrice(value: number, language: Lang): string {
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    return String(value)
  }
}

type Wall = Readonly<{ dateKey: string; month: string; day: string; hour: string; minute: string }>

function wallOf(iso: string, timeZone: string): Wall | null {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(ms))
    const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? ''
    const year = pick('year'); const month = pick('month'); const day = pick('day'); const hour = pick('hour'); const minute = pick('minute')
    if (year === '' || month === '' || day === '' || hour === '' || minute === '') return null
    return { dateKey: `${year}-${month}-${day}`, month, day, hour, minute }
  } catch {
    return null
  }
}

function titleOf(revision: RecordRevision, language: Lang, timeZone: string, lateMinutes: number): string {
  const wall = wallOf(revision.publishedAt, timeZone)
  const time = wall === null ? revision.publishedAt : `${wall.month}-${wall.day} ${wall.hour}:${wall.minute}`
  if (language === 'zh-CN') {
    const manual = revision.manualRefresh === true && revision.version > 1 ? ` · 手动刷新 · 第 ${revision.version} 版` : ''
    // 手动刷新版没有迟到概念（scheduledFor 仍是 08:00）；迟到只在定时稿上标。
    const late = revision.manualRefresh === true ? '' : lateMinutes >= 1 ? ` · 晚 ${lateMinutes} 分钟` : ''
    return `🐔 酉鸡 · 开盘定调 · ${time}${late}${manual}`
  }
  const manual = revision.manualRefresh === true && revision.version > 1 ? ` · Manual refresh · Version ${revision.version}` : ''
  const late = revision.manualRefresh === true ? '' : lateMinutes >= 1 ? ` · ${lateMinutes} min late` : ''
  return `🐔 Rooster · Opening Call · ${time}${late}${manual}`
}

function noCallReasonText(instrument: InstrumentVerdict, language: Lang): string {
  const main = instrument.horizons.find((horizon) => horizon.horizon === '24h')
  const reason = main?.noCallReason ?? null
  if (reason === null) return language === 'zh-CN' ? '今天不判断' : 'no call'
  if (reason.by === 'model') return reason.text.trim() === '' ? (language === 'zh-CN' ? '今天不判断' : 'no call') : reason.text
  const labels = NO_CALL_CODE_TEXT[language]
  return reason.codes.map((code) => labels[code] ?? code).join(language === 'zh-CN' ? '、' : ', ')
}

function previousDirectionOf(facts: readonly AgentFact[], instrument: InstrumentVerdict['instrument']): VerdictDirection | undefined {
  const fact = facts.find((entry) => entry.subject.toUpperCase() === instrument.toUpperCase() && entry.metric === 'previous-call-direction-24h')
  const value = fact?.value
  return value === 'bullish' || value === 'bearish' || value === 'range' ? value : undefined
}

type FocusEvent = Readonly<{
  scheduledAt?: string
  scheduledDate?: string
  name: string
  importance: string
  /** 已发布（有 actual / 生命周期已 released）的不再进「今日关注」。 */
  published: boolean
}>

function calendarEventsOf(facts: readonly AgentFact[]): readonly FocusEvent[] {
  const groups = new Map<string, {
    scheduledAt?: string; scheduledDate?: string; name?: string; importance?: string
    actual?: boolean; released?: boolean
  }>()
  for (const fact of facts) {
    if (fact.domain !== 'macro' || !CALENDAR_METRICS.has(fact.metric)) continue
    const key = fact.evidenceRefId ?? ''
    if (key === '') continue
    const group = groups.get(key) ?? {}
    if (fact.metric === 'scheduled-at' && typeof fact.value === 'string' && Number.isFinite(Date.parse(fact.value))) group.scheduledAt = fact.value
    if (fact.metric === 'scheduled-date' && typeof fact.value === 'string') group.scheduledDate = fact.value
    if (fact.metric === 'importance' && typeof fact.value === 'string') group.importance = fact.value
    if (fact.metric === 'lifecycle-state' && fact.value === 'released') group.released = true
    if ((fact.metric === 'actual' || fact.metric === 'reader-entered-actual')
      && fact.value !== null && fact.value !== undefined && String(fact.value).trim() !== '') group.actual = true
    if (fact.metric === 'event-name' && fact.subjectLabel !== undefined && fact.subjectLabel.trim() !== '') group.name = fact.subjectLabel
    if (group.name === undefined && fact.subjectLabel !== undefined && fact.subjectLabel.trim() !== '') group.name = fact.subjectLabel
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => ({
      ...(group.scheduledAt === undefined ? {} : { scheduledAt: group.scheduledAt }),
      ...(group.scheduledDate === undefined ? {} : { scheduledDate: group.scheduledDate }),
      name: group.name ?? '',
      importance: group.importance ?? '',
      published: group.actual === true || group.released === true
    }))
    .filter((event) => event.name !== '')
}

function todayFocusLine(snapshot: DerivationSnapshot, revision: RecordRevision, language: Lang, timeZone: string): string {
  const asOf = snapshot.asOf
  const events = calendarEventsOf(snapshot.facts)
  const caveats = snapshot.caveats ?? []
  const missingCalendar = caveats.includes('macro-calendar-unavailable') || (snapshot.missingDomains ?? []).includes('macro')
  const header = language === 'zh-CN' ? '今日关注：' : "Today's focus: "
  if (events.length === 0) {
    if (missingCalendar) return `${header}${language === 'zh-CN' ? '日程没读到' : 'calendar not read'}`
    return `${header}${language === 'zh-CN' ? '今天没有重要日程' : 'No tier-1 events today'}`
  }
  const asOfMs = Date.parse(asOf)
  const windowEnd = asOfMs + VERDICT_HORIZON_MS['24h']
  const asOfWall = wallOf(asOf, timeZone)
  const tomorrowWall = wallOf(new Date(asOfMs + 86_400_000).toISOString(), timeZone)
  const todayKey = asOfWall?.dateKey
  const tomorrowKey = tomorrowWall?.dateKey
  const upcoming: Array<Readonly<{ event: FocusEvent; sortMs: number }>> = []
  for (const event of events) {
    if (event.importance !== 'high') continue
    if (event.published) continue
    if (event.scheduledAt !== undefined) {
      const ms = Date.parse(event.scheduledAt)
      if (Number.isFinite(ms) && ms > asOfMs && ms <= windowEnd) upcoming.push({ event, sortMs: ms })
      continue
    }
    // 只有日期的一级日程不能丢：只写日期时按读者时区的今天/明天判断「接下来 24 小时」内的日程，不补时刻。
    if (event.scheduledDate !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(event.scheduledDate)
      && (event.scheduledDate === todayKey || event.scheduledDate === tomorrowKey)) {
      upcoming.push({ event, sortMs: Date.parse(`${event.scheduledDate}T23:59:59.000Z`) })
    }
  }
  upcoming.sort((left, right) => left.sortMs - right.sortMs)
  if (upcoming.length === 0) return `${header}${language === 'zh-CN' ? '今天没有重要日程' : 'No tier-1 events today'}`
  const labelOf = (entry: Readonly<{ event: FocusEvent; sortMs: number }>): string => {
    const event = entry.event
    if (event.scheduledAt === undefined) {
      const dayWord = event.scheduledDate === todayKey
        ? (language === 'zh-CN' ? '今天' : 'today')
        : event.scheduledDate === tomorrowKey
          ? (language === 'zh-CN' ? '明天' : 'tomorrow')
          : (event.scheduledDate ?? '')
      return language === 'zh-CN'
        ? `${dayWord} ${event.name}（一级）`
        : `${dayWord} ${event.name} (Tier 1)`
    }
    const wall = wallOf(event.scheduledAt, timeZone)
    const sameDay = wall !== null && asOfWall !== null && wall.dateKey === asOfWall.dateKey
    const nextDay = wall !== null && asOfWall !== null && Date.parse(`${wall.dateKey}T00:00:00Z`) - Date.parse(`${asOfWall.dateKey}T00:00:00Z`) === 86_400_000
    if (language === 'zh-CN') {
      const dayPrefix = sameDay ? '' : nextDay ? '明天 ' : wall === null ? '' : `${wall.month}-${wall.day} `
      const time = wall === null ? '' : `${wall.hour}:${wall.minute} `
      return `${dayPrefix}${time}${event.name}（一级）`
    }
    const dayPrefix = sameDay ? '' : nextDay ? 'tomorrow ' : wall === null ? '' : `${wall.month}-${wall.day} `
    const time = wall === null ? '' : `${wall.hour}:${wall.minute} `
    return `${dayPrefix}${time}${event.name} (Tier 1)`
  }
  const shown = upcoming.slice(0, 2).map(labelOf)
  const extra = upcoming.length - shown.length
  const separator = language === 'zh-CN' ? '；' : '; '
  const tail = extra > 0 ? `${separator}${language === 'zh-CN' ? `另有 ${extra} 条` : `${extra} more`}` : ''
  void revision
  return `${header}${shown.join(separator)}${tail}`
}

function bodyOf(
  revision: RecordRevision,
  snapshot: DerivationSnapshot,
  language: Lang,
  timeZone: string,
  lateMinutes: number
): string {
  const lines: string[] = []
  lines.push(language === 'zh-CN' ? '看多久 24 小时' : 'How long: 24 hours')
  for (const instrument of revision.instruments) {
    const symbol = instrument.priceBasis.symbol.replace('USDT', '')
    const main = instrument.horizons.find((horizon) => horizon.horizon === '24h')
    if (main === undefined) continue
    const directionLabel = DIRECTION_LABEL[language][main.direction]
    if (main.direction === 'no-call') {
      lines.push(language === 'zh-CN'
        ? `${symbol} 今天不判断 · 原因：${noCallReasonText(instrument, language)}`
        : `${symbol} No call today · reason: ${noCallReasonText(instrument, language)}`)
    } else {
      const levels = {
        above: instrument.keyLevels.above === null ? null : { price: instrument.keyLevels.above.price },
        below: instrument.keyLevels.below === null ? null : { price: instrument.keyLevels.below.price },
        startPrice: instrument.startPrice
      }
      const sentences = main.invalidation.map((entry) => conditionSentenceOf(entry, levels, language))
      const allocationLabel = main.allocation === null ? '' : ALLOCATION_LABEL[language][main.allocation]
      const head = language === 'zh-CN'
        ? `${symbol} ${directionLabel}${allocationLabel === '' ? '' : ` · 投入${allocationLabel}`}`
        : `${symbol} ${directionLabel}${allocationLabel === '' ? '' : ` · size: ${allocationLabel}`}`
      lines.push(sentences.length === 0 ? head : `${head} · ${sentences.join(language === 'zh-CN' ? '；' : '; ')}`)
    }
    const pricePieces: string[] = []
    if (instrument.keyLevels.above !== null) {
      pricePieces.push(`${language === 'zh-CN' ? '上方' : 'Upper'} ${formatPrice(instrument.keyLevels.above.price, language)}`)
    }
    if (instrument.keyLevels.below !== null) {
      pricePieces.push(`${language === 'zh-CN' ? '下方' : 'Lower'} ${formatPrice(instrument.keyLevels.below.price, language)}`)
    }
    if (pricePieces.length > 0) lines.push(pricePieces.join(' · '))
    if (main.direction !== 'no-call') {
      lines.push(`${language === 'zh-CN' ? '为什么这么看：' : 'Why this call: '}${instrument.why.text}`)
      const previous = previousDirectionOf(snapshot.facts, instrument.instrument)
      if (previous !== undefined && previous !== main.direction) {
        lines.push(language === 'zh-CN'
          ? `和上次比：改口（上次${DIRECTION_LABEL[language][previous]}）`
          : `vs last call: Flipped (was ${DIRECTION_LABEL[language][previous]})`)
      }
    }
  }
  const certainty = revision.instruments.flatMap((instrument) => {
    const main = instrument.horizons.find((horizon) => horizon.horizon === '24h')
    if (main === undefined || main.direction === 'no-call' || instrument.confidence === null) return []
    const symbol = instrument.priceBasis.symbol.replace('USDT', '')
    return [`${symbol} ${CONFIDENCE_LABEL[language][instrument.confidence]}`]
  })
  if (certainty.length > 0) {
    lines.push(`${language === 'zh-CN' ? '有多确定：' : 'How sure: '}${certainty.join(' · ')}`)
  }
  lines.push(todayFocusLine(snapshot, revision, language, timeZone))
  lines.push(language === 'zh-CN' ? '仅供参考，不构成投资建议' : 'For reference only; not investment advice.')
  void lateMinutes
  return lines.join('\n')
}

export function verdictReadyPushCopyOf(input: Readonly<{
  revision: RecordRevision
  snapshot: DerivationSnapshot
  timeZone: string
  lateMinutes: number
}>): VerdictReadyPushCopy {
  const { revision, snapshot, timeZone, lateMinutes } = input
  return {
    'zh-CN': {
      title: titleOf(revision, 'zh-CN', timeZone, lateMinutes),
      body: bodyOf(revision, snapshot, 'zh-CN', timeZone, lateMinutes),
      reason: '你打开了酉鸡开盘定调提醒。'
    },
    'en-US': {
      title: titleOf(revision, 'en-US', timeZone, lateMinutes),
      body: bodyOf(revision, snapshot, 'en-US', timeZone, lateMinutes),
      reason: 'You turned on Rooster opening-call alerts.'
    }
  }
}
