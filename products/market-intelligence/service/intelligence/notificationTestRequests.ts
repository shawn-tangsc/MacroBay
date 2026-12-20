import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { IntelligenceTestKind } from '@platform/notifications/contracts/intelligenceNotificationTest'

/** 一条测试消息的其余部分：事件 id **不在这里**，由 `buildIntelligenceTestRequest` 一处决定。 */
export type TestNotificationPayload = Omit<NotificationSubmitRequest, 'eventTypeId'>

import type {
  CalendarLandedTestCandidate,
  CalendarUpcomingTestCandidate
} from '@capabilities/event-watch/browser'

/**
 * 三条测试消息的**成品句**（中英各一份）。
 *
 * 两句写死在这里，原因不同：
 * - 正文首行的测试标记是**功能**：哪怕内容是真实候选，读者第一眼必须知道这是测试（Chief 2026-11-08）；
 * - 其余正文是样例本身的说明（来源、强度档位、距开始几分钟、实际值）。
 *
 * 都进 `test:` 去重域（`namespace: 'test'`）：测试不吃真实通知的键，也绝不占用它们。
 */
const TEST_MARK = { 'zh-CN': '这是测试消息，不是真实提醒。', 'en-US': 'This is a test message, not a real alert.' } as const
const TEST_TITLE = { 'zh-CN': '【测试】', 'en-US': '[Test] ' } as const

function rendered(zhTitle: string, zhBody: string, enTitle: string, enBody: string) {
  return {
    'zh-CN': { title: `${TEST_TITLE['zh-CN']}${zhTitle}`, body: `${TEST_MARK['zh-CN']}\n${zhBody}`, reason: TEST_MARK['zh-CN'] },
    'en-US': { title: `${TEST_TITLE['en-US']}${enTitle}`, body: `${TEST_MARK['en-US']}\n${enBody}`, reason: TEST_MARK['en-US'] }
  } as const
}

/** 「开始前」样例：窗口内那条印剩余分钟，兜底那条必须印**真实发生时间**（否则读者以为马上会提醒）。 */
export function buildCalendarUpcomingTestRequest(
  candidate: Extract<CalendarUpcomingTestCandidate, { kind: 'reminder' | 'nearest-future' }>,
  now: string
): TestNotificationPayload {
  const when = candidate.scheduledAt
  const zhWhen = candidate.kind === 'reminder' ? `距开始还有 ${candidate.remainingMinutes} 分钟` : `实际时间：${when}`
  return {
    namespace: 'test',
    // 模板要求四格都齐（事件键 · 国家 · 时刻 · 档位）：缺一格就展开不出键，提交会被判 missing-dedupe-key。
    dedupeVars: { builder: 'template', vars: { eventKey: candidate.eventKey, countryCode: 'xx',
      scheduledAt: candidate.scheduledAt, offsetMinutes: 'test' } },
    rendered: rendered(
      candidate.title,
      zhWhen,
      candidate.title,
      candidate.kind === 'reminder' ? `Starts in ${candidate.remainingMinutes} minutes` : `Actual time: ${when}`
    ),
    actions: [],
    occurredAt: now
  }
}

/** 「结果公布」样例：正文给实际值原文，与事件详情里显示的是同一个字段。 */
export function buildCalendarLandedTestRequest(
  candidate: Extract<CalendarLandedTestCandidate, { kind: 'landed' }>,
  now: string
): TestNotificationPayload {
  return {
    namespace: 'test',
    dedupeVars: { builder: 'template', vars: { eventId: candidate.eventKey, releaseAt: candidate.scheduledAt } },
    rendered: rendered(
      `${candidate.title} 已公布`,
      `实际值：${candidate.actual}`,
      `${candidate.title} released`,
      `Actual: ${candidate.actual}`
    ),
    actions: [],
    occurredAt: now
  }
}

/**
 * 事件 id **只在这里出现一次**，而且是字面量。
 *
 * 为什么不让每一条构造器各写一次：生产者门禁要能静态看见「这一处提交的是什么事件」，它顺着
 * `deps.submit(...)` 的实参去找构造函数体；把 id 藏在运行时数据里（对象属性、参数）它就判不出来，
 * 而判不出来就等于「看起来接了、其实没人能证明」。两条消息走的是同一个提交点，id 就该在同一个地方。
 */
export function buildIntelligenceTestRequest(
  kind: IntelligenceTestKind,
  payload: TestNotificationPayload
): NotificationSubmitRequest {
  const eventTypeId = kind === 'calendar-upcoming'
    ? 'market-intelligence.calendar.event-upcoming'
    : 'market-intelligence.macro.event-landed'
  /**
   * 投递面写死成「中心 + 手机」：测试消息不是业务事件，不该在读者桌面上弹一条。
   * 只收窄、不放大——`center` 平台必达；两条消息在这里共用同一条规则（B2：同一处）。
   */
  return { ...payload, eventTypeId, narrowedDisruptionLevels: ['center', 'channel'] }
}
