import { describe, expect, it } from 'vitest'

import { OPEN_SENTIMENT_ACTION_KEY } from '../../../../contracts/notificationEventKeys'
import { newsArrivalTemplates } from '../../../../contracts/newsArrivalSentences'
import { sentimentAlertTemplates } from '../../../../contracts/sentimentAlertSentences'
import { marketIntelligenceNotificationCopy } from '../../../shared/i18n/text/notifications'
import { intelligenceNotificationText } from '../../../settings/intelligence-notification/text'
import { productText } from '../../../shared/i18n/productText'

/**
 * 三档口径退役（用户 2026-12-13）：卡片/抽屉的强度小字不再翻成「低 / 中 / 高」，设置页也没有
 * 「最低强度」那一行。这条守着它们别回来——两处读取的名字一旦重新出现，就是旧口径复活。
 */
describe('news sentiment tier words retired', () => {
  for (const language of ['zh-CN', 'en-US'] as const) {
    it(`no tier words left in card copy or notification settings - ${language}`, () => {
      const detail = productText[language].pages.intelligence.portal.newsSentiment.drawer.detail as unknown as Record<string, unknown>
      expect(detail.strengthLevels).toBeUndefined()
      const settingsKeys = Object.keys(intelligenceNotificationText[language])
      expect(settingsKeys.filter((key) => key.startsWith('pages.intelligence.notification.threshold.'))).toEqual([])
      // 设置项与 IPC 都已退役：两语里不许再有 pushThreshold 这类键。
      expect(JSON.stringify(productText[language])).not.toContain('pushThreshold')
    })
  }
})

/**
 * 桌面提醒（R40）：**方向不外显**（2026-12-12 定）。通知正文只有时刻，不再有偏多/偏空这类词。
 */
describe('news arrival notice words', () => {
  for (const language of ['zh-CN', 'en-US'] as const) {
    it(`keeps direction out of the desktop notice — ${language}`, () => {
      // 2026-12-12 定：方向只作内部判据，不进任何读者可见的字。到达通知的正文只有时刻。
      const notice = newsArrivalTemplates[language]
      const visible = JSON.stringify({ title: notice.title, body: notice.body, reason: notice.reason })
      for (const word of ['偏多', '偏空', '中性', '分歧', 'bullish', 'bearish', 'neutral', 'mixed']) {
        expect(visible.toLowerCase()).not.toContain(word.toLowerCase())
      }
      expect(notice.body).toBe('{time}')
    })

    it(`labels the notice action by what it really does — ${language}`, () => {
      // 这一版只打开舆情页、不定位：标签只能是「打开舆情」。定位能力落地后才改「查看这条」。
      const label = marketIntelligenceNotificationCopy[language][OPEN_SENTIMENT_ACTION_KEY]
      expect(label).toBe(language === 'zh-CN' ? '打开舆情' : 'Open news')
      expect(label).not.toContain('查看这条')
      expect(label).not.toContain('View this')
    })
  }
})
