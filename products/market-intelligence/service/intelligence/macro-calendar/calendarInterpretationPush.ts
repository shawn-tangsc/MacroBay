import type { NotificationContentByLanguage, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { calendarBroadcastInterpretationMaxChars } from './calendarReleaseBroadcast'

/**
 * 解读出稿推手机（用户 2026-12-11）。
 *
 * 为什么单独一条：手机上此前只有「发布前播报」，解读是发布后才有，现有任何一条推送都不承载它，
 * 所以读者永远看不到。判据与 W8 殿行同一时刻、同一条口径：**只认 ready，失败不出**。
 *
 * 三条硬约束：
 * 1. **没有正文就不发**——不发「解读生成中」这类占位（用户 2026-12-11）；
 * 2. 双语各取各的正文：某语言没有 ready 行就不出那一段，绝不拿另一种语言顶替；
 * 3. 去重键＝事件键 + dataKey：同一份数据只推一次，重试出新稿是新一条。
 */
export const CALENDAR_INTERPRETATION_EVENT_ID = 'market-intelligence.calendar.interpretation' as const

/**
 * 标题与「为什么收到」：与播报同一做法（`calendarBroadcastNotifTitle`），
 * 播报自己的徽记与名字只此一处，这里同样只此一处，不散到调用点。
 */
export function calendarInterpretationNotifTitle(language: 'zh-CN' | 'en-US'): string {
  return language === 'en-US' ? '🐂 Ox · Release interpretation' : '🐂 丑牛 · 发布解读'
}

function reasonOf(language: 'zh-CN' | 'en-US'): string {
  return language === 'en-US'
    ? 'You turned on the release interpretation for calendar events.'
    : '你打开了日历事件的发布解读。'
}

/**
 * 正文：`事件名 · 期次` 一行 + 解读首段（按播报同一上限截断，超长留 `…`）。
 * 空正文返回 `undefined`——调用方据此**不提交**，不拿空串或占位顶上。
 */
export function renderCalendarInterpretationNotification(input: Readonly<{
  eventName?: string
  periodKey?: string
  'zh-CN'?: string
  'en-US'?: string
}>): NotificationContentByLanguage | undefined {
  const line = (language: 'zh-CN' | 'en-US'): string | undefined => {
    const text = input[language]
    if (text === undefined || text.trim() === '') return undefined
    const heading = [input.eventName ?? '', input.periodKey === undefined ? '' : `${input.periodKey} 期`]
      .filter((part) => part.trim() !== '').join(' · ')
    const clipped = text.trim().length > calendarBroadcastInterpretationMaxChars
      ? `${text.trim().slice(0, calendarBroadcastInterpretationMaxChars)}…`
      : text.trim()
    return heading === '' ? clipped : `${heading}\n${clipped}`
  }
  const zh = line('zh-CN')
  const en = line('en-US')
  if (zh === undefined && en === undefined) return undefined
  return Object.freeze({
    ...(zh === undefined ? {} : { 'zh-CN': { title: calendarInterpretationNotifTitle('zh-CN'), body: zh, reason: reasonOf('zh-CN') } }),
    ...(en === undefined ? {} : { 'en-US': { title: calendarInterpretationNotifTitle('en-US'), body: en, reason: reasonOf('en-US') } })
  } as NotificationContentByLanguage)
}

/** 提交形状：事件键 + dataKey 进 `dedupeVars`（平台按模板拼去重键，同一份数据只推一次）。 */
export function buildCalendarInterpretationRequest(input: Readonly<{
  eventKey: string
  dataKey: string
  content: NotificationContentByLanguage
  occurredAt: string
  sourceAgentId?: string
}>): NotificationSubmitRequest {
  return {
    eventTypeId: CALENDAR_INTERPRETATION_EVENT_ID,
    occurredAt: input.occurredAt,
    ...(input.sourceAgentId === undefined ? {} : { sourceAgentId: input.sourceAgentId }),
    dedupeVars: {
      builder: 'template',
      vars: { eventKey: input.eventKey, dataKey: input.dataKey }
    },
    rendered: input.content,
    actions: [],
    // 只送手机（批准表里有 center/toast，这里按次收窄）。
    narrowedDisruptionLevels: ['channel']
  }
}
