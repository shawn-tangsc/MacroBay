import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { NotificationContentByLanguage, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { notificationEventReasonKey, notificationEventTitleKey } from '@platform/notifications/contracts/platformNotificationEvents'
import { CALENDAR_NOTIFICATION_EVENT_IDS as IDS, CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'
import { calendarNotificationSentence } from './calendarNotificationCopy'

/**
 * **「这次补到的值该不该推给读者」由丑牛自己判断**（用户 2026-12-11 定）。
 *
 * 不是一张规则表：规则只留三条底线（免打扰、每小时上限、同事件同测度同值不重复），
 * 其余由一次**短问**判断——给事实包、问一个判断题，输出 `push` / `skip` + 一句具体理由。
 *
 * 三条不许越权的底线：
 * 1. **判断不了就不推**（模型失败/超时/输出解析不出 → `judge-unavailable`），不许默认推；
 * 2. 判断失败或 `skip` **也要在殿上留一行**，让「它判断过」与「它没看」分开；
 * 3. 上限与免打扰是硬闸：判断为 `push` 也可能被闸掉（闸掉时要说明是哪一条）。
 */
export const calendarValueFilledJudgePolicy = Object.freeze({
  /** 每小时最多推几条（用户定的数；没有现成配置，就写在这一处）。 */
  maximumPushesPerHour: 3,
  /** 一次判断的超时（超过即 `judge-unavailable`，不推）。 */
  timeoutMs: 20_000
})

export type CalendarValueFilledDecision = 'push' | 'skip'

/** 判断用的事实包（**只用事实**，不带历史对话）。 */
export type CalendarValueFilledFacts = Readonly<{
  /** 这次补到的是什么：共识 / 实际值 / 前值 / 公布时刻 / 官网页。 */
  measure: 'consensus' | 'actual' | 'previous' | 'release-time' | 'official-source'
  metricKey: string
  periodKey: string
  /** 指标档位：一级 / 二级 / 未分级。 */
  tier?: 1 | 2
  /** 发布时间距今多少分钟（负数＝还没发；正数＝已经过去）。 */
  releaseMinutesFromNow?: number
  /** 读者手上是否已有值（盘口/数据商给的）。 */
  readerHasValue?: boolean
  /** 这次的值，以及相对已有值/前值的偏离（原文展示串）。 */
  value?: string
  previousValue?: string
  /** 这条事件今天已经推过几次。 */
  pushedTodayCount: number
}>

/** 一次判断的结果：`judge-unavailable` 时 `reason` 必有，且**不许推**。 */
export type CalendarValueFilledJudgement = Readonly<{
  decision: CalendarValueFilledDecision | 'judge-unavailable'
  reason: string
}>

export function calendarValueFilledJudgePrompt(facts: CalendarValueFilledFacts): string {
  return [
    '你是宏观日历的编辑。刚在网上补到一条数据，判断**要不要现在推给读者手机**。',
    '只给事实，不要臆测；判断不了就说看不清。',
    '事实：',
    `- 测度：${facts.measure}`,
    `- 指标：${facts.metricKey}（期次 ${facts.periodKey}）`,
    `- 档位：${facts.tier === undefined ? '未分级' : facts.tier === 1 ? '一级' : '二级'}`,
    `- 距离发布时间：${facts.releaseMinutesFromNow === undefined ? '未知' : `${facts.releaseMinutesFromNow} 分钟`}`,
    `- 读者是否已有值：${facts.readerHasValue === true ? '已有' : '没有'}`,
    ...(facts.value === undefined ? [] : [`- 这次补到的值：${facts.value}`]),
    ...(facts.previousValue === undefined ? [] : [`- 前值：${facts.previousValue}`]),
    `- 这条事件今天已推：${facts.pushedTodayCount} 次`,
    '规则底线（越不过）：免打扰时段不推；每小时最多 3 条；同事件同测度同值不重复推。',
    '输出一行 JSON：{"decision":"push"|"skip","reason":"<一句具体理由，指到上面的事实>"}'
  ].join('\n')
}

/**
 * 解析判断：**只认形状**（有没有 `decision` 与 `reason`），不判断理由写得好不好——
 * 内容好不好是模型的事，卡它就是「用规则限制 AI 输出」。解析不出 = 判断不可用。
 */
export function parseCalendarValueFilledJudgement(text: string): CalendarValueFilledJudgement | undefined {
  const trimmed = text.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>
    const decision = parsed.decision
    const reason = parsed.reason
    if ((decision !== 'push' && decision !== 'skip') || typeof reason !== 'string' || reason.trim() === '') return undefined
    return Object.freeze({ decision, reason: reason.trim() })
  } catch {
    return undefined
  }
}

/** 三条底线（硬闸，AI 越不过）：返回 `undefined` 表示放行，否则是闸掉的理由。 */
export function calendarValueFilledRuleBlock(input: Readonly<{
  quietHours: boolean
  pushesThisHour: number
  duplicate: boolean
}>): string | undefined {
  if (input.quietHours) return 'quiet-hours'
  if (input.pushesThisHour >= calendarValueFilledJudgePolicy.maximumPushesPerHour) return 'hourly-cap'
  if (input.duplicate) return 'duplicate'
  return undefined
}

/** 标题与「为什么收到」**只从文案表取**（B 方案，2026-12-13）：代码里不再写可见字面量。 */
export function calendarValueFilledNotifTitle(language: 'zh-CN' | 'en-US'): string {
  return calendarNotificationSentence(language, notificationEventTitleKey(IDS.valueFilled))
}

function reasonOf(language: 'zh-CN' | 'en-US'): string {
  return calendarNotificationSentence(language, notificationEventReasonKey(IDS.valueFilled))
}

/** 正文：`事件名 · 期次` 一行 + `网上共识 3.7% · bea.gov`；同一轮多测度用 `/` 并列，最多 3 项。 */
export function renderCalendarValueFilledNotification(input: Readonly<{
  eventName: string
  periodKey: string
  items: readonly Readonly<{ measure: string; value: string; domain: string }>[]
}>): NotificationContentByLanguage | undefined {
  if (input.items.length === 0) return undefined
  const word = (measure: string, language: 'zh-CN' | 'en-US'): string => {
    if (language === 'en-US') return measure === 'consensus' ? 'Web consensus' : measure === 'actual' ? 'Actual' : measure === 'previous' ? 'Previous' : measure
    return measure === 'consensus' ? '网上共识' : measure === 'actual' ? '实际' : measure === 'previous' ? '前值' : measure
  }
  const body = (language: 'zh-CN' | 'en-US'): string => {
    const shown = input.items.slice(0, 3).map((item) => `${word(item.measure, language)} ${item.value} · ${item.domain}`)
    const more = input.items.length > 3 ? ` 等 ${input.items.length} 项` : ''
    return `${input.eventName} · ${input.periodKey} 期\n${shown.join(' / ')}${more}`
  }
  const contentOf = (language: 'zh-CN' | 'en-US'): { title: string; body: string; reason: string } | undefined => {
    const title = calendarValueFilledNotifTitle(language)
    const reason = reasonOf(language)
    // 文案表缺这一格就不发（调用方把 `undefined` 当「不推」）：不在这里凑一句新的可见文案。
    if (title === '' || reason === '') return undefined
    return { title, body: body(language), reason }
  }
  const zh = contentOf('zh-CN')
  const en = contentOf('en-US')
  if (zh === undefined && en === undefined) return undefined
  return Object.freeze({
    ...(zh === undefined ? {} : { 'zh-CN': zh }),
    ...(en === undefined ? {} : { 'en-US': en })
  })
}

/** 提交形状：去重键＝事件键 + 本批「测度=值」指纹（同值同键，值变了才是新一条）。 */
export function buildCalendarValueFilledRequest(input: Readonly<{
  eventKey: string
  content: NotificationContentByLanguage
  items: readonly Readonly<{ measure: string; value: string }>[]
  occurredAt: string
}>): NotificationSubmitRequest {
  const fingerprint = [...input.items].map((item) => `${item.measure}=${item.value}`).sort().join('|')
  return {
    eventTypeId: IDS.valueFilled,
    occurredAt: input.occurredAt,
    dedupeVars: { builder: 'template', vars: { eventKey: input.eventKey, filled: fingerprint } },
    rendered: input.content,
    actions: [],
    narrowedDisruptionLevels: ['channel']
  }
}

/**
 * **判断口：只问一次**（用户 2026-12-11 定「由丑牛自己判断」）。
 *
 * 三个「不推」都归到这里，调用方一律记 `judge-unavailable`：
 * - 平台调用失败 / 超时 / 被取消；
 * - 输出解析不出 `decision`+`reason`（只认形状，理由写得好不好不在这里判）；
 * - 调用抛错（含没接模型）。
 *
 * 为什么不在这里看理由内容：内容好不好是模型的事，拿词表卡它就是
 * 「用规则限制 AI 输出」（AGENTS.md 2026-12-09 那条红线）。
 */
export function createCalendarValueFilledJudge(input: Readonly<{
  invoke: StructuredModelInvocationService['invoke']
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  timeoutMs?: number
}>): (facts: CalendarValueFilledFacts) => Promise<CalendarValueFilledJudgement | undefined> {
  return async (facts) => {
    try {
      const result = await input.invoke({
        taskId: `${CALENDAR_PRODUCT_ID}.calendar-value-filled-judge:${facts.metricKey}:${facts.periodKey}:${facts.measure}`,
        messages: [{ role: 'user', content: calendarValueFilledJudgePrompt(facts) }],
        timeoutMs: input.timeoutMs ?? calendarValueFilledJudgePolicy.timeoutMs,
        // 平台会先解一层 JSON；这里原样回成文本，再走同一个「只认形状」的解析器。
        // 模型把它包成 `{"answer":"{…}"}` 时也照认（解析器取第一对花括号）。
        parse: (value: unknown) => ({ text: JSON.stringify(value) })
      })
      if (!result.ok) {
        input.log?.('warn', 'MI_CALENDAR_VALUE_FILLED_JUDGE_UNAVAILABLE', {
          metricKey: facts.metricKey, measure: facts.measure, upstreamCode: result.errorCode
        })
        return undefined
      }
      const judgement = parseCalendarValueFilledJudgement(result.output.text)
      if (judgement === undefined) {
        input.log?.('warn', 'MI_CALENDAR_VALUE_FILLED_JUDGE_UNPARSED', {
          metricKey: facts.metricKey, measure: facts.measure
        })
      }
      return judgement
    } catch (error) {
      input.log?.('warn', 'MI_CALENDAR_VALUE_FILLED_JUDGE_THREW', {
        metricKey: facts.metricKey, measure: facts.measure,
        reason: error instanceof Error ? error.message : 'threw'
      })
      return undefined
    }
  }
}
