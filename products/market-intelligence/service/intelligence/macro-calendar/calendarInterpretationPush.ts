import type { NotificationContentByLanguage, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import {
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS as IDS, notificationEventReasonKey, notificationEventTitleKey
} from '../../../contracts/notificationEventKeys'
import { calendarNotificationSentence } from './calendarNotificationCopy'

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
 * 标题与「为什么收到」：**只从文案表取**（B 方案，2026-12-13）。以前这里写死两句，
 * 表里再存一份，同一个通知在通知中心与真推送里就会由两个来源决定写哪句。
 * 徽记与名字因此也只有一处：表里那份。
 */
export function calendarInterpretationNotifTitle(language: 'zh-CN' | 'en-US'): string {
  return calendarNotificationSentence(language, notificationEventTitleKey(IDS.calendarInterpretation))
}

function reasonOf(language: 'zh-CN' | 'en-US'): string {
  return calendarNotificationSentence(language, notificationEventReasonKey(IDS.calendarInterpretation))
}

/**
 * 正文：`事件名 · 期次` 一行 + **解读全文逐字**（用户 2026-12-12：「你的分析应该有一篇完整的
 * 推送到客户这里的内容」）。不再按 120 字截断——读者收到的就是那一篇。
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
    const period = interpretationPeriodLabelOf(input.periodKey)
    const heading = [input.eventName ?? '', period === undefined ? '' : `${period} 期`]
      .filter((part) => part.trim() !== '').join(' · ')
    const full = text.trim()
    return heading === '' ? full : `${heading}\n${full}`
  }
  const contentOf = (language: 'zh-CN' | 'en-US', text: string | undefined):
    { title: string; body: string; reason: string } | undefined => {
    if (text === undefined) return undefined
    const title = calendarInterpretationNotifTitle(language)
    const reason = reasonOf(language)
    // 文案表缺这一格就不发：宁可不推，也不在这里补一句新的可见文案（那会变成第二个来源）。
    if (title === '' || reason === '') return undefined
    return { title, body: text, reason }
  }
  const zh = contentOf('zh-CN', line('zh-CN'))
  const en = contentOf('en-US', line('en-US'))
  if (zh === undefined && en === undefined) return undefined
  return Object.freeze({
    ...(zh === undefined ? {} : { 'zh-CN': zh }),
    ...(en === undefined ? {} : { 'en-US': en })
  } as NotificationContentByLanguage)
}

/**
 * 期次的**读者写法**：修订行的内部键是 `2026-M11`，读者看到的是 `2026-11`
 * （用户定过：期次写 `YYYY-MM 期`）。推送首行与殿行对象共用这一处，不许各写一份。
 * 认不出来的（日频 `2026-12-05`）原样返回。
 */
export function interpretationPeriodLabelOf(periodKey: string | undefined): string | undefined {
  if (periodKey === undefined) return undefined
  const trimmed = periodKey.trim()
  if (trimmed === '') return undefined
  const monthly = /^(\d{4})-M(\d{2})$/u.exec(trimmed)
  return monthly === null ? trimmed : `${monthly[1]}-${monthly[2]}`
}

/** 提交形状：事件键 + dataKey 进 `dedupeVars`（平台按模板拼去重键，同一份数据只推一次）。 */
export function buildCalendarInterpretationRequest(input: Readonly<{
  eventKey: string
  dataKey: string
  content: NotificationContentByLanguage
  occurredAt: string
  /** 第几版：重生成是新版本 → 去重键不同 → 真推一条新的；同一次生成重复提交仍被去重。 */
  generation?: number
  sourceAgentId?: string
}>): NotificationSubmitRequest {
  /**
   * **成品只有一种语言时，必须把它标出来**（2026-12-13 真机 `notification.copy-missing` 的真因）：
   * 平台的提交门在「没有 `edition`」时要求中英两份都齐（`missingRenderedField`），而解读是模型按
   * 读者语言写的一篇，物理上只可能有一份。平台为此留的口子就是这份契约：内容本身只有一种语言时
   * **只给那一份，用 `edition.locale` 说明是哪一种**（`notification-event-catalog-contract.md`
   * §3.3「只有一种语言的源头怎么办」，读侧按它挑、不拿另一种顶上）。
   *
   * `editionId` 用这一版解读自己的身份：落库供 `redeliverPush` 核对，不与日报期次混用。
   */
  const languages = (['zh-CN', 'en-US'] as const).filter((language) => input.content[language] !== undefined)
  const singleLanguage = languages.length === 1 ? languages[0] : undefined
  const generation = input.generation ?? 1
  return {
    eventTypeId: CALENDAR_INTERPRETATION_EVENT_ID,
    occurredAt: input.occurredAt,
    ...(input.sourceAgentId === undefined ? {} : { sourceAgentId: input.sourceAgentId }),
    ...(singleLanguage === undefined ? {} : {
      edition: { editionId: `interpretation:${input.eventKey}:${input.dataKey}:${generation}`, locale: singleLanguage }
    }),
    dedupeVars: {
      builder: 'template',
      vars: { eventKey: input.eventKey, dataKey: input.dataKey, generation: String(generation) }
    },
    rendered: input.content,
    actions: [],
    // 只送手机（批准表里有 center/toast，这里按次收窄）。
    narrowedDisruptionLevels: ['channel']
  }
}
