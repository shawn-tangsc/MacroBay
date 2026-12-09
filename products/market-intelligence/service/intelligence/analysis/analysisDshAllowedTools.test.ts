import { describe, expect, it } from 'vitest'

import { MACRO_ANALYSIS_ALLOWED_TOOLS, analysisDshAllowedToolsFor } from './analysisDshAllowedTools'

/**
 * 联网工具分配（Chief 2026-12-07）：只有宏观那条线（辰龙）拿到 web_search + web_fetch；
 * 别的分析档一个都不给。这里钉住两件事，少一件就红。
 */
describe('分析档的联网工具', () => {
  it('gives the macro line both web tools, by name', () => {
    const tools = analysisDshAllowedToolsFor('macro-calendar')
    expect(tools).toBeDefined()
    expect(tools).toContain('web_search')
    expect(tools).toContain('web_fetch')
    expect([...tools!].sort()).toEqual([...MACRO_ANALYSIS_ALLOWED_TOOLS].sort())
  })

  it('gives nothing to the other lines — no second web list grows quietly', () => {
    // 申猴是唯一例外（2026-12-09：正文缺失时要能自己抓、能搜），它有自己的守卫用例。
    for (const zodiacKey of ['scheduledOpen', 'market-state', 'capital', 'fear-greed', 'open-interest', 'daily-briefing', 'unknown']) {
      expect(analysisDshAllowedToolsFor(zodiacKey), zodiacKey).toBeUndefined()
    }
    expect(analysisDshAllowedToolsFor(undefined)).toBeUndefined()
  })
})
