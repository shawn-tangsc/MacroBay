import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS as IDS,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '@products/market-intelligence/catalogs/notificationEventKeys'
import { marketIntelligenceNotificationCopy } from '../desktop/shared/i18n/text/notifications'
import {
  calendarInterpretationNotifTitle, calendarTableNotificationSentence,
  calendarValueFilledNotifTitle, registerCalendarNotificationCopyPort, renderCalendarInterpretationNotification,
  renderCalendarValueFilledNotification
} from '@capabilities/event-watch'

registerCalendarNotificationCopyPort({
  sentence: (language, key) => calendarTableNotificationSentence(language, key)
})


/**
 * **推送文案的单一来源守卫（落在取用位置）** —— B 方案（用户/Chief 2026-12-13 定）。
 *
 * 为什么不能只加「代码拼出的标题 == 表里那条值」：今天两句一致，所以那条断言**一出生就是绿的**，
 * 挡不住「表在、字面量直传」——读者手机上出现的仍是代码里那串字。真正要挡的是**取用位置**：
 * 这两个文件里不许再出现那两句，标题与理由只能按 `IDS` 从文案表取。
 *
 * 反向用例：把任一句写回这两个文件（哪怕只是改成从字面量返回），第一条就红。
 * 等值断言留着防漂移：两边各自改，它会红。
 */
const pushFiles = [
  join(__dirname, '../../../capabilities/event-watch/macro-calendar/calendarInterpretationPush.ts'),
  join(__dirname, '../../../capabilities/event-watch/macro-calendar/calendarValueFilledJudge.ts')
] as const

/** 推送里读者能看到的四类句子：两条通知 × 中英 × 标题/理由。 */
const visibleSentences = [
  '🐂 丑牛 · 发布解读', '🐂 Ox · Release interpretation',
  '你打开了日历事件的发布解读。', 'You turned on the release interpretation for calendar events.',
  '🐂 丑牛 · 网上补到值', '🐂 Ox · Value filled from web',
  '你打开了日历事件的网上补值通知。', 'You turned on web value updates for calendar events.'
]

const sourceOf = (file: (typeof pushFiles)[number]): string => readFileSync(file, 'utf8')

describe('推送标题与理由：唯一来源是文案表，推送文件里不许再写可见字面量', () => {
  it('取用位置：两个推送文件里一句可见标题/理由都不出现', () => {
    for (const file of pushFiles) {
      const source = sourceOf(file)
      const leaked = visibleSentences.filter((sentence) => source.includes(sentence))
      expect(leaked, `${file} 里又写回了可见文案（表就闲置了）`).toEqual([])
    }
  })

  it('等值（防漂移）：代码交给推送的标题与理由 == 表里那条键的值', () => {
    const copy = marketIntelligenceNotificationCopy as unknown as Record<string, Record<string, string>>
    for (const language of ['zh-CN', 'en-US'] as const) {
      /**
       * 解读标题自 `58ca8301c` 起**带事件名**（用户 2026-12-15：手机上要一眼看出是哪条发布）。
       * 模板仍只有表里那一份，代码只做两件事：填 `{object}`；没有名字时去掉 `· {object}` 尾巴。
       * 所以判据从「逐字相等」改成「两种取法都等于同一模板的一次变形」——仍然挡漂移，
       * 且不会因为多一个可选参数就误报。
       */
      const titleTemplate = copy[language]![notificationEventTitleKey(IDS.calendarInterpretation)]
      expect(calendarInterpretationNotifTitle(language, 'CPI'))
        .toBe(titleTemplate.replace('{object}', 'CPI'))
      expect(calendarInterpretationNotifTitle(language))
        .toBe(titleTemplate.replace(/\s*·\s*\{object\}\s*$/u, '').trim())
      const interpretation = renderCalendarInterpretationNotification({
        eventName: 'CPI', periodKey: '2026-11', [language]: '正文' } as never)![language]!
      expect(interpretation.reason)
        .toBe(copy[language]![notificationEventReasonKey(IDS.calendarInterpretation)])
      expect(interpretation.title).toBe(calendarInterpretationNotifTitle(language, 'CPI'))

      expect(calendarValueFilledNotifTitle(language))
        .toBe(copy[language]![notificationEventTitleKey(IDS.calendarValueFilled)])
      const filled = renderCalendarValueFilledNotification({ eventName: 'CPI', periodKey: '2026-11',
        items: [{ measure: 'actual', value: '2.9%', domain: 'bea.gov' }] })![language]!
      expect(filled.reason).toBe(copy[language]![notificationEventReasonKey(IDS.calendarValueFilled)])
      expect(filled.title).toBe(calendarValueFilledNotifTitle(language))
    }
  })
})
