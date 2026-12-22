import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { analysisAuthorFor } from '@platform/ai/analysis-run/run/authors'
import {
  analysisAuthorZodiacKeys,
  analysisRoleForTrigger
} from '@capabilities/briefing'

/**
 * 回归守卫（2026-12-22 解析全失败事故）：`191065d4d` 删掉 `intelligenceModule` 时把
 * `configureAnalysisAuthors` / `registerAnalysisAuthorForRole` 一并删了，`analysisAuthorFor`
 * 恒为 undefined，分析引擎退回直连模型供应商（4xx）——所有分析都记成失败。
 * 这里在装配后的干净树上断言关键角色都返回 DSH 作者，且与 `analysisRoleForTrigger`（dshRole）一致。
 */
const CASES = [
  {
    name: '重点舆情手动解读',
    run: { triggerKey: 'news.manual', moduleId: 'news-sentiment' },
    roleKey: 'news-sentiment',
    agentId: 'zodiac-monkey'
  },
  {
    name: '重点舆情模块信号',
    run: { triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' },
    roleKey: 'news-sentiment',
    agentId: 'zodiac-monkey'
  },
  {
    name: '定时盘口（亚盘）',
    run: { triggerKey: 'schedule.asia.open', moduleId: null },
    roleKey: 'scheduledOpen',
    agentId: 'zodiac-rooster'
  },
  {
    name: '日历发布刷新',
    run: { triggerKey: 'calendar.refresh', moduleId: 'macro-calendar' },
    roleKey: 'calendarBroadcast',
    agentId: 'zodiac-ox'
  },
  {
    name: '日历模块信号',
    run: { triggerKey: 'signal.macro-calendar.cpi', moduleId: 'macro-calendar' },
    roleKey: 'calendarBroadcast',
    agentId: 'zodiac-ox'
  },
  {
    name: '国债/利率路径',
    run: { triggerKey: 'signal.ust-rates.policy-path-repricing', moduleId: 'ust-rates' },
    roleKey: 'macro-calendar',
    agentId: 'zodiac-dragon'
  },
  {
    name: '资金面',
    run: { triggerKey: 'signal.capital.stablecoin-flow', moduleId: 'capital' },
    roleKey: 'capital',
    agentId: 'zodiac-goat'
  },
  {
    name: 'ETF 流量',
    run: { triggerKey: 'signal.etf-flows.anomaly', moduleId: 'etf-flows' },
    roleKey: 'capital',
    agentId: 'zodiac-goat'
  },
  {
    name: '合约持仓/费率',
    run: { triggerKey: 'signal.funding-rate.flip', moduleId: 'funding-rate' },
    roleKey: 'open-interest',
    agentId: 'zodiac-dog'
  },
  {
    name: '市场状态',
    run: { triggerKey: 'signal.market-state.sharp-move-btc', moduleId: 'market-state' },
    roleKey: 'market-state',
    agentId: 'zodiac-rat'
  },
  {
    name: '恐贪与偏斜',
    run: { triggerKey: 'signal.fear-greed.spike', moduleId: 'fear-greed' },
    roleKey: 'fear-greed',
    agentId: 'zodiac-tiger'
  }
] as const

describe('analysis author registrations (DSH 生肖作者)', () => {
  it.each(CASES)('$name 返回 DSH 作者，且角色与 dshRole 一致', ({ run, roleKey, agentId }) => {
    const dshRole = analysisRoleForTrigger(run.triggerKey, run.moduleId ?? null)
    expect(dshRole).toMatchObject({ zodiacKey: roleKey, agentId })

    const author = analysisAuthorFor(run)
    expect(author, '装配后必须登记作者，否则引擎退回直连模型供应商').toBeDefined()
    expect(typeof author?.invoke).toBe('function')
  })

  it('同一角色的多个触发键共用同一枚作者，不同角色不共用', () => {
    const newsManual = analysisAuthorFor({ triggerKey: 'news.manual', moduleId: 'news-sentiment' })
    const newsSignal = analysisAuthorFor({ triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' })
    expect(newsManual).toBeDefined()
    expect(newsSignal).toBe(newsManual)

    const asia = analysisAuthorFor({ triggerKey: 'schedule.asia.open' })
    const europe = analysisAuthorFor({ triggerKey: 'schedule.europe.open' })
    expect(asia).toBeDefined()
    expect(europe).toBe(asia)
    expect(asia).not.toBe(newsManual)
  })

  it('覆盖角色表里的全部已登记作者角色', () => {
    expect(analysisAuthorZodiacKeys).toEqual(expect.arrayContaining([
      'open-interest', 'calendarBroadcast', 'capital', 'news-sentiment',
      'macro-calendar', 'scheduledOpen', 'market-state', 'fear-greed'
    ]))
    // 每个已登记角色都必须有代表触发键能解析出作者（不允许留空角色）。
    const covered = new Set<string>(CASES.map(entry => entry.roleKey))
    for (const roleKey of analysisAuthorZodiacKeys) {
      expect(covered.has(roleKey), `缺少 ${roleKey} 的触发键样本`).toBe(true)
    }
  })

  it('分析运行时不留直连模型供应商的回退', () => {
    const source = readFileSync(join(__dirname, 'analysisRuntime.ts'), 'utf8')
    expect(source).not.toContain('deps.structuredModelInvocation')
    expect(source).not.toContain('authorInvocation ??')
  })
})
