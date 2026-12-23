import { describe, expect, it } from 'vitest'

import { computeFreshness, freshnessThresholdMs } from './freshness'

/**
 * 新鲜度单一计算（技术设计 §4.2 / §11.8；PRD §5.5）：
 * 手动档不判过期；均衡 / 实时档超过刷新周期 2 倍才标过期；时点缺失或不可解析为未知。
 */
describe('retrospect 新鲜度计算', () => {
  const now = '2026-12-22T12:00:00.000Z'

  it('手动档不判过期：很旧的数据仍是 fresh，不标 stale；无时点为 unknown', () => {
    expect(computeFreshness('manual', '2026-12-01T00:00:00.000Z', now)).toBe('fresh')
    expect(computeFreshness('manual', null, now)).toBe('unknown')
  })

  it('均衡档超过 2 个 5 分钟周期才过期', () => {
    expect(freshnessThresholdMs('balanced')).toBe(600_000)
    expect(computeFreshness('balanced', '2026-12-22T11:50:00.000Z', now)).toBe('fresh')
    expect(computeFreshness('balanced', '2026-12-22T11:49:59.999Z', now)).toBe('stale')
  })

  it('实时档同样按 5 分钟快照周期，超过 2 个周期才过期', () => {
    expect(freshnessThresholdMs('realtime')).toBe(600_000)
    expect(computeFreshness('realtime', '2026-12-22T11:50:00.000Z', now)).toBe('fresh')
    expect(computeFreshness('realtime', '2026-12-22T11:49:59.999Z', now)).toBe('stale')
  })

  it('时点缺失或不可解析是 unknown，不冒充 fresh 也不冒充 stale', () => {
    expect(computeFreshness('balanced', null, now)).toBe('unknown')
    expect(computeFreshness('balanced', 'not-a-time', now)).toBe('unknown')
    expect(computeFreshness('balanced', '2026-12-22T11:59:00.000Z', 'not-a-time')).toBe('unknown')
  })

  it('同一策略与时刻只有唯一结果', () => {
    const observed = '2026-12-22T11:50:00.000Z'
    expect(computeFreshness('realtime', observed, now)).toBe(computeFreshness('realtime', observed, now))
  })
})
