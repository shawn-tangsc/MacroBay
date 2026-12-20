import { describe, expect, it } from 'vitest'

import { triggerLineOf } from '@capabilities/market-watch/browser'

/**
 * 触发句的唯一实现（2026-12-10）：说「发生了什么事」，不说规则名、不印账本键名。
 * 这个模块是服务端（生成记录）与渲染层（历史退路）共用的那一个。
 */
describe('触发句：说事，不说规则名', () => {
  it('turns the real range break into what happened, with the move', () => {
    // 用户真机数据：close 49,898.7 / rangeHigh 48,750。
    const line = triggerLineOf({ ruleId: 'range-break-btc', readings: [{ key: 'close', value: 49_898.7 }, { key: 'rangeHigh', value: 48_750 }] }, 'zh-CN') ?? ''
    expect(line).toContain('BTC')
    expect(line).toContain('冲过了最近三天的最高点')
    expect(line).toContain('48,750')
    expect(line).toContain('49,898.7')
    expect(line).toContain('涨了 2.4%')
    for (const jargon of ['区间', '上沿', '规则', '阈值', 'close', 'rangeHigh']) expect(line).not.toContain(jargon)
    expect(line.endsWith('所以现在给你这份分析。')).toBe(true)
  })

  it('says a sharp move in plain words', () => {
    const line = triggerLineOf({ ruleId: 'sharp-move-btc', readings: [{ key: 'returnPercent', value: -0.92 }] }, 'zh-CN') ?? ''
    expect(line).toContain('15 分钟动了 0.92%')
    expect(line).not.toContain('急动')
  })

  it('names both combinations when a reading flipped, and never invents a “from”', () => {
    const names = ['钱在躲', '钱变贵', '钱在冒险（还留着保险）', '不怕了', '只有加密在动']
    expect(triggerLineOf({ ruleId: 'reading-flip', readings: [{ key: 'readingChange', value: 0 }, { key: 'previousLanded', value: 1 }, { key: 'previousScenarioIndex', value: 0 }, { key: 'scenarioIndex', value: 2 }] }, 'zh-CN', names))
      .toContain('从「钱在躲」变成了「钱在冒险（还留着保险）」')
    expect(triggerLineOf({ ruleId: 'reading-flip', readings: [{ key: 'readingChange', value: 0 }, { key: 'previousLanded', value: 0 }, { key: 'scenarioIndex', value: 3 }] }, 'zh-CN', names))
      .toContain('现在几条线的走势是「不怕了」')
  })

  it('leaves other rules to their own path', () => {
    // 非市场状态规则不改说法：那是另一个决定，这里返回 undefined，调用方走老路径。
    expect(triggerLineOf({ ruleId: 'etf-flow-anomaly', readings: [] }, 'zh-CN')).toBeUndefined()
  })
})
