import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import {
  DEFAULT_CALENDAR_LANDED_COUNTRIES,
  calendarLandedCountryMatches,
  type CalendarLandedCountrySelection
} from '../../../contracts/calendarLandedCountries'
import { assessMarketCalendarSurprise, exceedsSurpriseTrigger } from '../../../contracts/macro/marketCalendarSurprise'
import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS as EVENT_IDS } from '../../../contracts/notificationEventKeys'
import { notificationAuthorOf } from '../../../contracts/notificationAuthorAgent'
import { providerReleaseSurprisePolicy } from '../analysis/providerReleaseSurprisePolicy'
import { recognizePeriodicity, type SurprisePeriodicity } from './macroEventCopy'
import { renderMacroEventSentence } from './macroEventSentence'
import { firstSeenReleaseWindowMs } from '../analysis/significanceChangeMatcher'

/**
 * 「这条日历发布超出预期」出站为一条通知。
 *
 * **触发点在采集侧，不在分析闸门里。** 发布发生了，就该说一次；分析跑不跑是读者的选择，不该决定
 * 「发生了」要不要被说出来。之前挂在分析闸门上，结果是日历照常刷新、读者什么也收不到——这不是
 * 分析的问题，是触发点选错了。
 *
 * **筛选条件没有跟着变**：`macro.event-landed` 在签字表里写的是「只报超出预期，不报常规发布」。
 * 所以这里沿用分析侧那一条判据——`providerReleaseSurprisePolicy` 的三条边界，加上契约里唯一的
 * 阈值（`exceedsSurpriseTrigger`）。这里**不重算、也不放松**：算不出来的不报，报出来的都过了线。
 * 只挪触发点、不顺手改口径，是这次改动的全部内容。
 *
 * 三件事交给平台：去重键由模板 `calendar:{eventId}:{releaseAt}` 展开；同一事件重复采集只算一次；
 * 进哪个表面由批准表与读者的订阅决定。没有动作、也没有落点——外壳今天只认设置分区。
 */

/** 稳定 handler id：换名字会让平台把它当成另一个生产者。 */
export const MACRO_EVENT_LANDED_PRODUCER_ID = 'market-intelligence.calendar-refresh'

export type MacroEventLanding = Readonly<{
  eventId: string
  releaseAt: string
  /** 规范化国家代码（`US` / `JP`…）；有表就翻，没表就显示代码。 */
  countryCode: string
  /** 已注册指标的稳定标识；0xRouter 那条路没有它，指标名用源站原文。 */
  eventNameKey?: string
  /** 源站标题原文（没有稳定标识时就是指标名本身）。 */
  title: string
  /** 源串原样，不拆数值、不补单位（`displayValue` 只有字符串）。 */
  actual: string
  consensus: string
  /** 缺前值是今天唯一会出现的缺值；缺就不传。 */
  previous?: string
  comparison: 'above' | 'below' | 'matched'
  periodicity?: SurprisePeriodicity
}>

export const macroEventLandedPolicy = Object.freeze({
  /**
   * 只报最近这一天内到点的发布。
   *
   * 这条窗口不判断「重不重要」——那是阈值的事；它只回答「现在说还来不来得及」：一次首装或补采
   * 会把整月的历史读回来，那些不是新闻。与意外信号的「近期发布」共用同一个数。
   */
  freshnessMs: firstSeenReleaseWindowMs,
  /** 一次刷新最多提交几条：窗口内挤了一批发布时，不该一口气推几十条。 */
  maximumPerRefresh: 20,
  /** 本进程里已经说过的（键相同就不再重复提交）；跨进程由平台去重键兜住。 */
  submittedMemoryMs: 2 * 24 * 60 * 60 * 1_000
})

export type MacroEventLandedSubmit = (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>

/** 一条痕迹：被吞掉多少、失败几次。吞掉不等于看不见。 */
export type MacroEventLandedTrace = (line: Readonly<{
  kind: 'suppressed-not-comparable' | 'suppressed-below-threshold' | 'submit-failed'
  count: number
  detail?: string
}>) => void

export type LandingSelection = Readonly<{
  landings: readonly MacroEventLanding[]
  /**
   * 到了点、也拿到了公布值，却没有通知的条数。
   *
   * 分两种：算不出偏差（缺预期、单位对不上），以及没过阈值（例行发布）。两种都不报，但**必须
   * 能被数出来**——否则「筛得对」和「读漏了」在日志里长得一模一样。
   */
  /**
   * `webConsensus`：预期是网上抓来的，所以**不参与偏离判定**（Chief 2026-12-10 §2.7）。
   * 单独一档，不并进 `notComparable`——那一档说的是「算不出偏差」，这里说的是「算得出但不该用它」。
   */
  suppressed: Readonly<{ notComparable: number; belowThreshold: number; missingTitle: number; importanceNotSelected: number;
    webConsensus: number }>
}>

/**
 * 这一页里哪些发布值得现在说。
 *
 * 判据顺序与旧路径一致：先看是不是这条流管的事（选中的国家 + 高重要性 + 经济指标），再看偏差有没有
 * 过线；「到点」与「拿到了公布值」只是前置条件。身份取 `observationKey`——`eventKey` 是每批采集
 * 的 HMAC，每次刷新都会变，拿它做去重键等于每轮都当成一条新事件。
 */
/**
 * 「事件发生后也告诉我」那一行（配置页「日历事件 → 发生后」）：
 * - `includeMatched: false`（默认）只报超出预期的发布，与既有 N5 行为一致；
 * - `true` 时**符合预期也报**，但仍受 `importance` 约束——不加重要性约束的「符合也报」
 *   等于把过阈值的闸整个拿掉，美国数据一天几十条会全到手机；
 * - `importance` 缺省仍只推「高」。
 */
export type LandedReleaseFilter = Readonly<{
  includeMatched?: boolean
  importance?: readonly ('high' | 'medium' | 'low')[]
  /**
   * 读者在「发生后」段选的「哪些国家的数据」。
   *
   * 缺省 = `DEFAULT_CALENDAR_LANDED_COUNTRIES`（只美国），也就是改版前的行为；判定只走
   * `calendarLandedCountryMatches` 一处，这里不重写三档语义、也不另造「未知桶」。
   */
  landedCountries?: CalendarLandedCountrySelection
}>

export function selectLandedReleases(
  events: readonly MarketCalendarEvent[],
  asOf: string,
  seen?: ReadonlySet<string>,
  filter?: LandedReleaseFilter
): LandingSelection {
  const asOfMs = Date.parse(asOf)
  if (!Number.isFinite(asOfMs)) {
    return Object.freeze({ landings: [], suppressed: { notComparable: 0, belowThreshold: 0, missingTitle: 0,
      importanceNotSelected: 0, webConsensus: 0 } })
  }
  const policy = providerReleaseSurprisePolicy
  const landings: MacroEventLanding[] = []
  let notComparable = 0
  let belowThreshold = 0
  let missingTitle = 0
  let importanceNotSelected = 0
  /** 预期是网上抓来的：不算偏离、不发通知（单独一档，不冒充「不可比」）。 */
  let webConsensus = 0
  const importance = filter?.importance ?? [policy.qualifyingImportance]
  const includeMatched = filter?.includeMatched === true
  for (const event of events) {
    if (event.providerActual === null) continue
    const releaseAt = typeof event.scheduledAt === 'string' ? event.scheduledAt : undefined
    const releasedMs = Date.parse(releaseAt ?? '')
    if (!Number.isFinite(releasedMs) || releasedMs > asOfMs) continue
    if (asOfMs - releasedMs > macroEventLandedPolicy.freshnessMs) continue
    // 国家这一道由读者在「发生后」段选择（默认只美国＝改版前的行为）；语义只在
    // `calendarLandedCountryMatches` 一处定义，三个档位在「国家未知」上两两不同。
    const landedCountries = filter?.landedCountries ?? DEFAULT_CALENDAR_LANDED_COUNTRIES
    if (!calendarLandedCountryMatches(landedCountries, event.countryCode)) continue
    // 重要性按读者勾选的档位放行；缺省仍只推「高」。
    // 没有重要性＝不在读者勾选的任何档里（默认只推 high）：计入同一原因，不猜档位。
    if (event.importance === undefined || !importance.includes(event.importance)) { importanceNotSelected += 1; continue }
    if (event.eventType !== policy.qualifyingEventFamily) continue
    // 指标名为空 → 标题会变成「美国  高于预期」：双空格、没有指标，比不发更糟。
    // 与「算不出偏差不报」同性质，所以算进 suppressed，而不是静默跳过。
    if (event.title.trim() === '') { missingTitle += 1; continue }
    /**
     * **网上共识不参与偏离判定**（Chief 2026-12-10 §2.7）：偏离通知是对读者的强断言，
     * 不能建立在我方上网抓来的预期上——通知只认源公布的共识与盘口。
     * 这条也顺带让「同一期只发一次」的名额不被它占掉：没进来就不占。
     */
    if (event.valueSources?.consensus === 'web-backfill') { webConsensus += 1; continue }
    const assessment = assessMarketCalendarSurprise(event.providerActual, event.consensus)
    const matched = includeMatched && assessment.direction === 'inline'
    if (!exceedsSurpriseTrigger(assessment) && !matched) {
      if (assessment.absoluteDifference === null) notComparable += 1
      else belowThreshold += 1
      continue
    }
    const eventId = typeof event.observationKey === 'string' && event.observationKey.length > 0 ? event.observationKey : event.eventKey
    if (seen?.has(`${eventId}:${releaseAt}`) === true) continue
    const actual = readDisplayValue(event.providerActual)
    const consensus = readDisplayValue(event.consensus)
    // 不可比的一对不会走到这里（`exceedsSurpriseTrigger` 已经判过）；再挡一次是为了类型与文本。
    if (actual === undefined || consensus === undefined) { notComparable += 1; continue }
    const comparison = assessment.direction === 'miss' ? 'below' : assessment.direction === 'inline' ? 'matched' : 'above'
    landings.push({
      eventId,
      releaseAt: releaseAt!,
      countryCode: event.countryCode!,
      ...(event.eventNameKey === undefined ? {} : { eventNameKey: event.eventNameKey }),
      title: event.title,
      actual,
      consensus,
      ...(readDisplayValue(event.providerPrevious) === undefined ? {} : { previous: readDisplayValue(event.providerPrevious)! }),
      comparison,
      ...(recognizePeriodicity(event.title) === undefined ? {} : { periodicity: recognizePeriodicity(event.title)! })
    })
    // 一批补采可能把窗口内好几条都读回来；上限让一次刷新不至于变成一串要人逐条划掉的推送。
    if (landings.length >= macroEventLandedPolicy.maximumPerRefresh) break
  }
  return Object.freeze({
    landings: Object.freeze(landings),
    suppressed: Object.freeze({ notComparable, belowThreshold, missingTitle, importanceNotSelected, webConsensus })
  })
}

/**
 * 一条落地 → 一次提交。**句子在这里拼**（契约 v2.56）：标题（国家 / 指标 / 方向）与正文（三值 + 口径）
 * 中英各一份，平台只按读者语言挑一份。拼不出就不提交——那是源头没拼完，不是平台的降级动作。
 */
export function buildMacroEventLandedRequest(landing: MacroEventLanding): NotificationSubmitRequest | undefined {
  if (typeof landing.eventId !== 'string' || landing.eventId === '') return undefined
  if (!Number.isFinite(Date.parse(landing.releaseAt))) return undefined
  // 没有指标名就没有标题可读：整条不发（选择那一步已经数过，这里再挡一次）。
  if (landing.title.trim() === '') return undefined
  const rendered = renderMacroEventSentence({
    countryCode: landing.countryCode,
    ...(landing.eventNameKey === undefined ? {} : { eventNameKey: landing.eventNameKey }),
    title: landing.title,
    actual: landing.actual,
    consensus: landing.consensus,
    ...(landing.previous === undefined ? {} : { previous: landing.previous }),
    comparison: landing.comparison,
    ...(landing.periodicity === undefined ? {} : { periodicity: landing.periodicity })
  })
  if (rendered === undefined) return undefined

  return {
    eventTypeId: EVENT_IDS.macroEventLanded,
    producerId: MACRO_EVENT_LANDED_PRODUCER_ID,
    /**
     * **谁产出了这条通知**（通道线 2026-12-06）：手机「回复某条推送」按它把问题落回这个角色。
     * 不传也能发，但回复只会落到默认角色；键来自产品清单，不写中文标题、不从标题反解。
     */
    // 宏观发布这条由辰龙产出（旧 `macro-event-analyst` 已退役，2026-12-10）。
    ...(notificationAuthorOf('macro-calendar') === undefined ? {} : { sourceAgentId: notificationAuthorOf('macro-calendar')! }),
    dedupeVars: { builder: 'template', vars: { eventId: landing.eventId, releaseAt: landing.releaseAt } },
    rendered,
    actions: [],
    // 数据描述的那个时刻，不是我们发现的时刻：晚到的数据仍属于它自己那条发布。
    occurredAt: landing.releaseAt
  }
}

/**
 * 提交；一条通知发不出去不能把已经写好的采集判成失败，所以吞掉提交异常——**但留下痕迹**。
 *
 * 空 catch 与「本来就没有事件」同形：今天已经有一条红被它藏了半天。这里把次数交给 `trace`，
 * 默认写一行日志，计数与原因都要能看见。
 */
export async function notifyMacroEventLandings(
  submit: MacroEventLandedSubmit | undefined,
  landings: readonly MacroEventLanding[],
  seen?: Map<string, number>,
  trace?: MacroEventLandedTrace
): Promise<number> {
  if (!submit || landings.length === 0) return 0
  let sent = 0
  let failed = 0
  let lastError: string | undefined
  for (const landing of landings) {
    const key = `${landing.eventId}:${landing.releaseAt}`
    if (seen?.has(key) === true) continue
    const request = buildMacroEventLandedRequest(landing)
    if (request === undefined) continue
    try {
      await submit(request)
      sent += 1
      seen?.set(key, Date.parse(landing.releaseAt) + macroEventLandedPolicy.submittedMemoryMs)
    } catch (error) {
      failed += 1
      lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    }
  }
  if (failed > 0) {
    const line = { kind: 'submit-failed' as const, count: failed, ...(lastError === undefined ? {} : { detail: lastError }) }
    if (trace) trace(line)
    else console.warn(`[macro-calendar] ${failed} 条发布通知没有提交成功${lastError ? `：${lastError}` : ''}`)
  }
  return sent
}


/** 缺值天然是「没有这个键」：空串、占位符都算缺（解析层已丢过一轮，这里再兜一次）。 */
function readDisplayValue(value: Readonly<{ displayValue: string }> | null | undefined): string | undefined {
  const text = value?.displayValue.trim()
  if (text === undefined || text === '' || text === '-' || text === '--' || text === '—' || text.toLowerCase() === 'n/a') {
    return undefined
  }
  return text
}
