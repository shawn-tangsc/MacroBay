import { describe, expect, it } from 'vitest'

import { decideSignalRevision, signalRevisionPolicy } from './analysisSignalRevisionPolicy'

/**
 * 「数据被修订 → 允许再跑一次分析」（用户 2026-12-08 拍板 A 方案）。
 *
 * 真实案例：ETF 在 12-04 这个交易日先跑过一次（BTC 净流出 4.8 亿），T+1 补报把它改成 10.6 亿，
 * 规则再次命中、通知照发，分析却被去重吞掉——读者看到「有新数据」却没有任何解读。
 *
 * 判据只有一条：任一读数相对变化（绝对值）达到阈值。覆盖率数字不算读数。
 */
describe('数据修订判据', () => {
  it('相对变化 30% → 判修订，并给出变化最大的那一键', () => {
    const decision = decideSignalRevision({
      previousValues: { netFlowUsd: -480_000_000 },
      currentValues: { netFlowUsd: -624_000_000 }
    })
    expect(decision.revision).toBe(true)
    if (!decision.revision) return
    expect(decision.change).toEqual({ key: 'netFlowUsd', previous: -480_000_000, current: -624_000_000, relativeChange: 0.3 })
  })

  it('相对变化 10% → 不判修订（同一天不重跑）', () => {
    expect(decideSignalRevision({
      previousValues: { netFlowUsd: -480_000_000 },
      currentValues: { netFlowUsd: -528_000_000 }
    }).revision).toBe(false)
  })

  it('正好 20% → 判修订（阈值是「达到」不是「超过」）', () => {
    expect(decideSignalRevision({
      previousValues: { percent: 0.5 },
      currentValues: { percent: 0.6 }
    }).revision).toBe(true)
  })

  it('覆盖率数字变了不算修订（coveredDays 50% 也不许触发重跑）', () => {
    expect(decideSignalRevision({
      previousValues: { netFlowUsd: -480_000_000, coveredDays: 2, requiredDays: 3 },
      currentValues: { netFlowUsd: -480_000_000, coveredDays: 3, requiredDays: 3 }
    }).revision).toBe(false)
  })

  it('上一版是 0：绝对值变了就是修订（0 → 4.8 亿是实打实的新读数）', () => {
    expect(decideSignalRevision({ previousValues: { netFlowUsd: 0 }, currentValues: { netFlowUsd: -480_000_000 } }).revision).toBe(true)
    // 两边都是 0：没变，不判。
    expect(decideSignalRevision({ previousValues: { netFlowUsd: 0 }, currentValues: { netFlowUsd: 0 } }).revision).toBe(false)
  })

  it('没有上一行 / 读数缺失：不判修订（读不到不等于被改了）', () => {
    expect(decideSignalRevision({ previousValues: undefined, currentValues: { netFlowUsd: -480_000_000 } }).revision).toBe(false)
    expect(decideSignalRevision({ previousValues: { netFlowUsd: Number.NaN }, currentValues: { netFlowUsd: -480_000_000 } }).revision).toBe(false)
    expect(decideSignalRevision({ previousValues: { other: 1 }, currentValues: { netFlowUsd: -480_000_000 } }).revision).toBe(false)
  })

  it('阈值与「一天最多一次修订」都在同一份 policy 里，且是 20%', () => {
    expect(signalRevisionPolicy.minimumRelativeChange).toBe(0.2)
    expect(signalRevisionPolicy.maximumRevisionsPerDay).toBe(1)
    expect(signalRevisionPolicy.excludedValueKeys).toEqual(['coveredDays', 'requiredDays'])
  })
})
