import type { DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import { sessionReadingsDate } from '../../../contracts/dailyBriefingSession'
import { usEquityCalendarDay } from '../macro-calendar/tradingDayCalendar'
import {
  briefingDisplayNumbers,
  formatBriefingChangeDisplay,
  formatBriefingValueDisplay
} from './dailyBriefingFactDisplay'
import { normalizedNumericTokens } from './dailyBriefingNumericFacts'

/**
 * 「这条读数属于哪一个交易日」——正文引用它时必须说得出来。
 *
 * 用户 2026-11-29 真机：一期 11-29（周末）的日报在结论段、观察点、依据段三处都拿 ETF 净流出当
 * **当下**事实，而那条数字是 11-27 那个交易日的。事实本身的 `window` 就是 `trading-day`
 * （ETF 的 T+1 发布、周末不发数都是对的，采集链不动），错的是**正文没把它属于哪一天带出来**。
 *
 * 三条判据只在这里写一次：
 * 1. **哪一天**：日收盘读数按那一场存成 `YYYY-MM-DDT00:00:00.000Z`（`dailyBriefingMarketRows`
 *    就是这么写的，`tradingSessionsBehind` 也直接切前 10 位），所以日期戳读数直接用那串日期；
 *    带时刻的读数（黄金、合成美元、盘中金价）说的是那一刻，按**交易所当地日**判。用读者时区判
 *    会把北京周六早上判成美东周五（页头那句「美股取 X 收盘」就是这个理由）。
 * 2. **比什么**：本期这一天的交易所日历日（统计截止那一刻落在美东的哪一天）。拿 `edition.date`
 *    比会把每个工作日的 ETF 都判成「不同日」（读者日期总比美东晚一天），于是每期都要加那句。
 * 3. **写什么**：`11-27`，与页头那半句同一个格式化函数（`sessionReadingsDate`）——同一份日期在
 *    本仓只有一种写法。
 *
 * 判据是**结构**的：正文里出现了这条事实的值的写法（数字出处），同一段里就必须出现那一天；
 * 只查「该带的日期带了没有」，不查句式、不列词表——「今天」「当日」这些词本身不是错，错的是
 * 一句话让读者以为那是最新数据。
 */

/** 日收盘读数的日期戳：整点 UTC 零点就是「那一场」，不是那一刻。 */
const dayStampedReading = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.000)?Z$/
const calendarDatePattern = /^\d{4}-\d{2}-\d{2}$/

export type TradingDayFact = Readonly<{
  /** 正文引用时点名用的 id（`data:etf-btc`），修复提示靠它指路。 */
  factId: string
  /** 这条事实的交易日（`YYYY-MM-DD`）。 */
  day: string
  /** 读者看到的写法（`11-27`）：页头那半句与正文必须同一个。 */
  token: string
  /** 这条事实的值的正文写法（归一后的数字 token），用来判断「正文引用了它没有」。 */
  numbers: ReadonlySet<string>
  /** 是不是**最近一场**已完成的交易时段：只有它才配说「上一交易日」。 */
  lastSession: boolean
}>

/** 一条读数属于哪个交易日：日期戳取日期本身，带时刻的取交易所当地日。 */
export function tradingDaySessionDay(observedAt: string | null | undefined): string | undefined {
  if (typeof observedAt !== 'string') return undefined
  const stamped = dayStampedReading.exec(observedAt)
  const day = stamped ? stamped[1] : usEquityCalendarDay(observedAt)
  return day !== undefined && calendarDatePattern.test(day) ? day : undefined
}

/**
 * 本期这一天的交易所日历日。
 *
 * 不拿 `edition.date`：那是读者时区里的今天，与美东那天常常差一天（见文件头 2）。
 */
export function briefingSessionDay(document: DailyBriefingDocument): string | undefined {
  return usEquityCalendarDay(document.edition.windowEnd)
}

/**
 * 最近一场已完成的交易时段（`YYYY-MM-DD`）：「上一交易日」这四个字只配它。
 *
 * 取文档自己的 `session.readingsDate`——那是建档时用闭市表算出来的上一场（`buildSession`），
 * 校验与提示词这一层拿不到闭市表，只能信它。没有那个字段时退回截止那一刻的交易所日历日：
 * 这只在「截止落在交易日收盘之后」时成立，而那时两者本来就相等；表不可用的休市日会因此偏严，
 * 结果是**只写日期、不写「上一交易日」**，不会把关系说错。
 */
export function lastCompletedSessionDay(document: DailyBriefingDocument): string | undefined {
  const readings = document.session?.readingsDate
  if (readings !== undefined && calendarDatePattern.test(readings)) return readings
  return usEquityCalendarDay(document.edition.windowEnd)
}

/**
 * 需要交代日期的交易日事实：有值、日期可判、且**不是本期那天**。
 *
 * `stale` 行也算：它照样有值、照样会被正文引用，而且比 `available` 更需要说清是哪一天。
 * 没有值（`unavailable` / 空档）的行不在其中——没有数字就没有引用。
 */
export function staleTradingDayFacts(document: DailyBriefingDocument): readonly TradingDayFact[] {
  const sessionDay = briefingSessionDay(document)
  if (sessionDay === undefined) return []
  const lastSession = lastCompletedSessionDay(document)
  const locale = document.edition.locale
  const facts: TradingDayFact[] = []
  for (const row of [...document.data.market, ...document.data.funds]) {
    if (row.window !== 'trading-day' || row.value === null) continue
    const day = tradingDaySessionDay(row.observedAt)
    if (day === undefined || day === sessionDay) continue
    const numbers = new Set<string>()
    for (const display of [
      formatBriefingValueDisplay(row.value, locale),
      formatBriefingChangeDisplay(row.change, locale)
    ]) {
      // 一位数在这些行之间是共用的（`0.00%` 的资金费率、`-6bp` 的利率变化），认不出是哪条事实；
      // 拿它当「引用了这一条」会逼模型给一个不相干的数字配日期。
      for (const token of briefingDisplayNumbers(display)) {
        if (token.replace(/^-/, '').length >= 2) numbers.add(token)
      }
    }
    if (numbers.size === 0) continue
    facts.push(Object.freeze({
      factId: `data:${row.id}`, day, token: sessionReadingsDate(day), numbers, lastSession: day === lastSession
    }))
  }
  return Object.freeze(facts)
}

/**
 * 写作提示词用：哪几条事实要先交代日期，以及能不能说「上一交易日」。
 *
 * 不能的时候只给日期（`11-25 收盘`）：那是 ETF 再迟一场的情形，说「上一交易日」会指错。
 */
export type TradingDayDateHint = Readonly<{ token: string; lastSession: boolean }>

export function tradingDayDateHints(document: DailyBriefingDocument): Readonly<Record<string, TradingDayDateHint>> {
  const hints: Record<string, TradingDayDateHint> = {}
  for (const fact of staleTradingDayFacts(document)) {
    hints[fact.factId] = Object.freeze({ token: fact.token, lastSession: fact.lastSession })
  }
  return Object.freeze(hints)
}

/**
 * 这段话有没有说出「那一天」。
 *
 * 判据只认**日期本身出现**，不认措辞（「上一交易日」「那一场」都行）；但**同一个日的几种正常写法都得算**：
 * 模型写「12 月 1 日」「12/1」「12-01」说的是同一天。12-03 那两期就是死在这里——它写了日期，只是写成
 * 中文式，而判据只认 `12-01`，于是四轮重写全被拒、整版失败（用户 2026-12-03 真机）。
 * 这不是放宽：换一种写法不改变「读者知不知道是哪一天」。
 */
export function namesTradingDay(text: string, fact: Readonly<{ day: string; token: string }>): boolean {
  if (text.includes(fact.token)) return true
  const [year, month, day] = fact.day.split('-')
  if (month === undefined || day === undefined) return false
  const monthNumber = String(Number(month))
  const dayNumber = String(Number(day))
  const variants = [
    `${monthNumber}/${dayNumber}`,
    `${monthNumber}月${dayNumber}日`,
    `${monthNumber} 月 ${dayNumber} 日`,
    `${month}月${day}日`,
    `${month} 月 ${day} 日`,
    // 英文里的 `Dec 1` / `December 1` 由模型自己按本期语言写，这里只补最常见的月份缩写形式。
    `${month}-${day}`,
    `${year}-${month}-${day}`
  ]
  return variants.some((variant) => text.includes(variant))
}

/**
 * 一段正文引用了「不是本期那天」的交易日事实、却没写出那一天 → 返回点名细节；没有就是 `undefined`。
 *
 * 只判这一条：**引用了就必须说清是哪一天的**。写哪几个字（「上一交易日」「上周五」「11-27 那一场」）
 * 归模型，判据只管那一天出现没有——所以这里没有任何句式正则与词表。
 */
export function missingTradingDayDate(
  field: string,
  text: string,
  facts: readonly TradingDayFact[]
): string | undefined {
  if (facts.length === 0) return undefined
  const tokens = new Set(normalizedNumericTokens(text))
  if (tokens.size === 0) return undefined
  for (const fact of facts) {
    const cited = [...fact.numbers].some((number) => tokens.has(number))
    if (!cited || namesTradingDay(text, fact)) continue
    // 修复提示只说「写哪一天」，「上一交易日」这个关系词由提示词按 `lastSession` 决定：
    // 说不说得上关系，取决于它是不是最近一场，不是这条判据管的事。
    return `${field}: ${fact.factId} is the ${fact.day} session's reading; name ${fact.token} in this field`
  }
  return undefined
}
