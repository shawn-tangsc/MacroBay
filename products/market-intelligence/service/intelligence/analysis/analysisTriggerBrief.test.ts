import { describe, expect, it } from 'vitest'

import { triggerBriefLines, triggerBriefOf } from './analysisTriggerBrief'

/**
 * 触发证据注入（Chief 2026-12-06 拍板）：阈值走账本、不做快照事实。
 * 这一组钉的是「只搬运、不重算、不补默认值」：账本写什么就引用什么，认不出的键一个都不写。
 */
const evidence = (values: Record<string, number>, overrides: Partial<{ ruleId: string; severity: 'high' | 'medium' | 'low' }> = {}) => ({
  signalCount: 1,
  signals: [{
    severity: overrides.severity ?? 'medium' as const,
    observedAt: '2026-12-05T21:00:00.000Z',
    window: { unit: 'trading-days' as const, amount: 1, upperBoundMs: null },
    values,
    moduleId: 'ust-rates' as const,
    ruleId: overrides.ruleId ?? 'curve-shift',
    asset: null
  }]
})

describe('市场状态信号的触发读数', () => {
  /** 急动那条规则写进账本的形状：收益、阈值、越界幅度成对出现。 */
  const marketState = (values: Record<string, number>, ruleId = 'sharp-move-btc') => ({
    signalCount: 1,
    signals: [{
      severity: 'medium' as const, observedAt: '2026-12-07T06:15:00.000Z',
      window: { unit: 'buckets' as const, amount: 1, bucketMs: 900_000, upperBoundMs: 900_000 },
      values, moduleId: 'market-state' as const, ruleId, asset: null
    }]
  })

  it('carries the 15-minute return and the threshold the ledger recorded', () => {
    // 用户 2026-12-07：「触发也要说明刚刚发生了什么」——第一段要能说「BTC 15 分钟跌 0.92%、越过 0.75%」。
    const entries = triggerBriefOf({ language: 'zh-CN', evidence: marketState({ returnPercent: -0.92, thresholdPercent: 0.75, excessPercent: 0.17 }) })
    expect(entries).toBeDefined()
    const lines = triggerBriefLines({ entries: entries!, language: 'zh-CN' })
    expect(lines[0]).toContain('规则命中')
    expect(lines).toContain('  15 分钟收益 -0.92%，触发阈值 0.75%')
  })

  it('prints the reader name the name table supplies, the clock, and a human window', () => {
    // 表由产出这些 id 的那条线给；这里只接线与渲染色，不自己命名。
    const lines = triggerBriefLines({
      entries: triggerBriefOf({ language: 'zh-CN', evidence: marketState({ returnPercent: -0.92, thresholdPercent: 0.75 }) })!,
      language: 'zh-CN',
      ruleName: (ruleId) => (ruleId === 'sharp-move-btc' ? 'BTC 急动' : undefined),
      clock: () => '14:16'
    })
    expect(lines[0]).toContain('BTC 急动')
    expect(lines[0]).toContain('14:16')
    // 机读窗口不许原样给模型：`bucket 1` 要写成读得懂的那一档。
    expect(lines[0]).not.toContain('bucket 1')
    expect(lines[0]).not.toContain('sharp-move-btc')
  })

  it('renders a 15-minute bucket as “15 分钟”, not as “1 桶”', () => {
    // 真账本行的形状（2026-12-06T12:45Z 那次 sharp-move-btc）：window 是 `buckets 1`，桶长 15 分钟。
    // 读者要的是时长；把 `buckets 1` 原样给模型，正文里就会冒出「1 桶」。
    const row = {
      signalCount: 1,
      signals: [{
        severity: 'medium' as const, observedAt: '2026-12-06T12:45:00.000Z',
        window: { unit: 'buckets' as const, amount: 1, bucketMs: 900_000, upperBoundMs: 900_000 },
        values: { returnPercent: 3.0109, thresholdPercent: 1.5 }, moduleId: 'market-state' as const,
        ruleId: 'sharp-move-btc', asset: null
      }]
    }
    const lines = triggerBriefLines({
      entries: triggerBriefOf({ language: 'zh-CN', evidence: row })!,
      language: 'zh-CN',
      ruleName: () => 'BTC 急动',
      clock: () => '20:45'
    })
    expect(lines[0]).toContain('BTC 急动')
    expect(lines[0]).toContain('15 分钟')
    expect(lines[0]).not.toContain('桶')
    expect(lines[0]).not.toContain('buckets')
  })

  it('writes only the reading when the ledger has no threshold, and never invents one', () => {
    // 账本缺阈值就只写读数：从读数倒推一个阈值，等于替规则编参数。
    const lines = triggerBriefLines({ entries: triggerBriefOf({ language: 'zh-CN', evidence: marketState({ observedPercent: 0.2 }) })!, language: 'zh-CN' })
    expect(lines).toContain('  越界幅度 0.2%（这次没有阈值读数）')
  })
})

describe('情绪跳变的触发读数（寅虎）', () => {
  /** 账本形状：跳幅 + 是否跨档 + 阈值（阈值只记不念）。 */
  const fearGreed = (values: Record<string, number>) => ({
    signalCount: 1,
    signals: [{
      severity: 'high' as const, observedAt: '2026-12-07T04:30:00.000Z',
      window: { unit: 'calendar-days' as const, amount: 1, upperBoundMs: 1_800_000 },
      values, moduleId: 'fear-greed' as const, ruleId: 'fear-greed-index-move', asset: null
    }]
  })

  it('carries the move and the band change, and never prints the threshold', () => {
    // 用户 2026-12-07：「触发也要说明刚刚发生了什么」——写「从 55 掉到 6、跨了一档」，不写我们的线画在哪。
    const lines = triggerBriefLines({
      entries: triggerBriefOf({ language: 'zh-CN', evidence: fearGreed({ observedMove: -49, crossedBucket: 1, thresholdPoints: 5, absoluteFloorPoints: 15 }) })!,
      language: 'zh-CN'
    })
    expect(lines).toContain('  恐惧贪婪指数跳幅 -49点（这次没有阈值读数）')
    expect(lines).toContain('  情绪跨了一档')
    expect(lines.join('\n')).not.toContain('触发阈值')
    // 没跨档时这一句不印（0 与「没写」不是一件事）。
    const quiet = triggerBriefLines({
      entries: triggerBriefOf({ language: 'zh-CN', evidence: fearGreed({ observedMove: -2, crossedBucket: 0 }) })!,
      language: 'zh-CN'
    })
    expect(quiet.join('\n')).not.toContain('情绪跨了一档')
  })
})

describe('触发证据 → 问题里的那一段', () => {
  it('carries the trigger value, its threshold and the observation day as the ledger wrote them', () => {
    const entries = triggerBriefOf({
      language: 'zh-CN',
      evidence: evidence({ change10yBp: 8.2, threshold10yBp: 8, adjacentTradingDays: 1 })
    })
    expect(entries).toBeDefined()
    const lines = triggerBriefLines({ entries: entries!, language: 'zh-CN' })
    // 不传名字表就写「规则命中」，**绝不回落到 kebab id**（模型会照抄进正文）。
    expect(lines[0]).toContain('规则命中')
    expect(lines[0]).not.toContain('curve-shift')
    // 裸 ISO 不许出现在题面里：不传 clock 就只留 HH:mm。
    expect(lines[0]).toContain('21:00')
    expect(lines[0]).not.toContain('2026-12-05T21:00:00.000Z')
    expect(lines).toContain('  10 年期单日变动 8.2bp，触发阈值 8bp')
    // 没写进账本的读数不许出现在提示里（不许拿别处的数补）。
    expect(lines.join('\n')).not.toContain('2 年期单日变动')
  })

  it('writes the flag as a sentence only when it actually happened', () => {
    const crossed = triggerBriefOf({ language: 'zh-CN', evidence: evidence({ changeSpreadBp: 3, thresholdSpreadBp: 5, crossedZero: 1 }) })
    expect(triggerBriefLines({ entries: crossed!, language: 'zh-CN' })).toContain('  利差跨过 0')
    const quiet = triggerBriefOf({ language: 'zh-CN', evidence: evidence({ changeSpreadBp: 5.4, thresholdSpreadBp: 5 }) })
    expect(triggerBriefLines({ entries: quiet!, language: 'zh-CN' }).join('\n')).not.toContain('跨过 0')
  })

  it('answers "nothing to cite" instead of inventing a reading for keys it does not know', () => {
    expect(triggerBriefOf({ language: 'zh-CN', evidence: evidence({ somethingElse: 3 }) })).toBeUndefined()
    // 被拒的那一次不是这次运行：`skipped` 那一形没有 signals。
    expect(triggerBriefOf({ language: 'zh-CN', evidence: { severity: 'medium', observedAt: 'x', window: { unit: 'trading-days', amount: 1, upperBoundMs: null }, values: { change10yBp: 9 } } })).toBeUndefined()
    expect(triggerBriefOf({ language: 'zh-CN', evidence: null })).toBeUndefined()
  })

  it('renders the path rule without borrowing the curve wording', () => {
    const entries = triggerBriefOf({
      language: 'zh-CN',
      evidence: evidence({ change24hPp: 12.5, thresholdPp: 10, expectationChange24hBp: 9, thresholdExpectationBp: 8 }, { ruleId: 'policy-path-repricing', severity: 'high' })
    })
    const lines = triggerBriefLines({ entries: entries!, language: 'zh-CN' })
    expect(lines[0]).toContain('规则命中')
    expect(lines.join('\n')).toContain('领先桶概率 24 小时变动 12.5pp，触发阈值 10pp')
    expect(lines.join('\n')).toContain('五桶合成隐含变动 24 小时的变动 9bp，触发阈值 8bp')
  })
})
