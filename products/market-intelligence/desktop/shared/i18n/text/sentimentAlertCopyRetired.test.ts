import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { marketIntelligenceNotificationCopy } from './notifications'

/**
 * `market-intelligence.sentiment.alert` 已无生产者（评分侧推送链整条退役：8b4d5ec19、12efa061c），
 * 桌面这一半的文案随声明一起退役（用户 2026-12-13：没用的过期功能删干净）。
 *
 * 两条判据：**成品表里不再有该事件的任何键**；**源码里不再把该事件接进文案表**。
 */
describe('舆情推送事件文案已退役', () => {
  it('两语文案表里没有该事件的键', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const keys = Object.keys(marketIntelligenceNotificationCopy[locale])
      expect(keys.filter((key) => key.includes('sentiment.alert')), locale).toEqual([])
    }
  })

  it('文案表源码里不再 import 或引用该事件的模板', () => {
    const source = readFileSync(join(__dirname, 'notifications.ts'), 'utf8')
    expect(source).not.toContain('sentimentAlertTemplates')
    expect(source).not.toContain('IDS.sentimentAlert')
  })
})
