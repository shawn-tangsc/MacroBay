import { describe, expect, it } from 'vitest'

import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import {
  sourceAgentIdOfBot,
  sourceAgentIdOfModule,
  sourceAgentIdOfRun
} from '../analysis-runtime/marketRuntimeLine'

/**
 * 手机上「回复这条推送」要落到那条推送的角色上（用户 2026-12-06）。
 * 这里的判据只有一条：**能确定才给角色键，不确定就省略**——编一个角色比不传更糟，
 * 读者会把问题问到一个没发这条东西的角色那里。
 */
describe('推送的角色键', () => {
  it('takes the declared owner first, then the same-name role — never a wild guess', () => {
    // 同名：角色表里生肖键与模块 id 一致。
    expect(sourceAgentIdOfModule('fear-greed')).toBe('zodiac-tiger')
    expect(sourceAgentIdOfModule('open-interest')).toBe('zodiac-dog')
    expect(sourceAgentIdOfModule('news-sentiment')).toBe('zodiac-monkey')
    // **显式归属**（`MODULE_ZODIAC`）：模块 id 与角色键不同名，但表里写了谁写，就取谁。
    // 日历发布 2026-12-10 移交丑牛；ETF 净流与资金费率并入资金面/永续持仓的落款。
    expect(sourceAgentIdOfModule('macro-calendar')).toBe('zodiac-ox')
    expect(sourceAgentIdOfModule('etf-flows')).toBe('zodiac-goat')
    expect(sourceAgentIdOfModule('funding-rate')).toBe('zodiac-dog')
    // 表里没有、角色表里也没有同名键：不猜、不近似配。
    expect(sourceAgentIdOfModule('ust-rates')).toBeUndefined()
    expect(sourceAgentIdOfModule(null)).toBeUndefined()
    expect(sourceAgentIdOfModule('')).toBeUndefined()
  })

  it('角色键一律来自 `agentRoles`，不是手写字面量', () => {
    const declared = new Set(agentRoles.map((role) => role.agentId))
    for (const moduleId of ['market-state', 'fear-greed', 'capital', 'macro-calendar', 'news-sentiment', 'open-interest']) {
      const found = sourceAgentIdOfModule(moduleId)
      expect(found).toBeDefined()
      expect(declared.has(found!)).toBe(true)
    }
  })

  it('谁写的优先：花名册能反查出角色就用它，反查不到再退到模块', () => {
    const roster: Record<string, string> = { 'zodiac-rabbit': 'session-rabbit' }
    const resolve = (botId: string): string | undefined =>
      Object.entries(roster).find(([, mapped]) => mapped === botId)?.[0]

    // 兔子写的运行，但模块是恐惧贪婪：报兔子（是谁写的比在哪条线上更硬）。
    expect(sourceAgentIdOfRun({ authorBotId: 'session-rabbit', moduleId: 'fear-greed' }, resolve)).toBe('zodiac-rabbit')
    // 花名册里没有这只 bot：退到模块。
    expect(sourceAgentIdOfRun({ authorBotId: 'session-unknown', moduleId: 'fear-greed' }, resolve)).toBe('zodiac-tiger')
    // 产品侧作者（null）+ 有模块归属：报模块那个角色。
    expect(sourceAgentIdOfRun({ authorBotId: null, moduleId: 'fear-greed' }, resolve)).toBe('zodiac-tiger')
    // 都没有：不传，不编。
    expect(sourceAgentIdOfRun({ authorBotId: null, moduleId: null }, resolve)).toBeUndefined()
    expect(sourceAgentIdOfRun({}, resolve)).toBeUndefined()
  })

  it('一条手动按条解读（authorBotId 为空、moduleId=news-sentiment）落在申猴', () => {
    // 2026-12-07：手动入队补上 moduleId 之后，运行行的 author_bot_id 仍是 null（DSH 作者不写
    // 这一列），署名靠模块归属反查——这条钉住「补了 moduleId 不等于补了署名」的读侧结论。
    expect(sourceAgentIdOfRun({ authorBotId: null, moduleId: 'news-sentiment' })).toBe('zodiac-monkey')
    expect(sourceAgentIdOfRun({ authorBotId: null, moduleId: 'news-sentiment' }))
      .toBe(sourceAgentIdOfRun({ authorBotId: null, moduleId: 'news-sentiment' }))
  })

  it('bot id 为空或反查失败一律 undefined', () => {
    expect(sourceAgentIdOfBot(null)).toBeUndefined()
    expect(sourceAgentIdOfBot('')).toBeUndefined()
    expect(sourceAgentIdOfBot('session-x', () => undefined)).toBeUndefined()
    expect(sourceAgentIdOfBot('session-x', () => 'zodiac-rat')).toBe('zodiac-rat')
  })
})
