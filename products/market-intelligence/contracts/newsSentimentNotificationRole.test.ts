import { describe, expect, it } from 'vitest'

import { marketIntelligenceAgents } from './productAgents'
import { NEWS_SENTIMENT_NOTIFICATION_AGENT_ID } from './newsSentimentNotificationRole'

/**
 * 舆情推送的产出角色必须**真的在清单里**（用户 2026-12-06 的判据③）。
 *
 * 为什么这条要独立成用例：手写一个清单里没有的 id，平台查得到、回复却只会落回默认角色——
 * 症状是「问了舆情，答的是市场解读员」，而任何类型检查都不会红。
 */
describe('news sentiment notification role', () => {
  it('is a role registered in the product manifest', () => {
    const registered = marketIntelligenceAgents.map((agent) => agent.id)
    expect(registered).toContain(NEWS_SENTIMENT_NOTIFICATION_AGENT_ID)
  })

  it('is a machine key, not a display title', () => {
    // 中文标题不是身份：标题会改，反解出来的 id 就会静默失效。
    expect(NEWS_SENTIMENT_NOTIFICATION_AGENT_ID).toMatch(/^[a-z0-9][a-z0-9-]*$/u)
    expect(NEWS_SENTIMENT_NOTIFICATION_AGENT_ID).not.toMatch(/[\u3400-\u4dbf\u4e00-\u9fff\s]/u)
  })

  it('is not the default agent the platform would fall back to', () => {
    // 写成默认角色等于没写：回复照旧落在数字货币市场解读员身上，而台账会显示「已补」。
    const fallback = marketIntelligenceAgents.find((agent) => agent.isDefault === true)?.id
    expect(fallback).toBeDefined()
    expect(NEWS_SENTIMENT_NOTIFICATION_AGENT_ID).not.toBe(fallback)
  })
})
