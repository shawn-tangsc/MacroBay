import { describe, expect, it } from 'vitest'

import { compareSentimentDrivers } from './newsSentimentDriverOrder'

/**
 * 三问链路不问置信度，那批行的 confidence 缺席。排序不能让「缺席」被当成 0——
 * 那样它们会永远排在最后，而它们并不是更弱的条目。
 */
describe('舆情列表排序：置信度缺席不按 0 参与', () => {
  const row = (id: string, strength: number, confidence?: number | null) => ({
    id,
    publishedAt: '2026-12-08T00:00:00.000Z',
    strength,
    ...(confidence === undefined ? {} : { confidence })
  })

  it('三条无置信度 + 两条有：无的那些不许被挤到最后', () => {
    const rows = [
      // 有置信度但强度低：9 分（1 × 90）
      row('old-a', 1, 90),
      row('old-b', 1, 80),
      // 无置信度但强度高：按 0 参与时得分 0，会被压到最后
      row('new-a', 5),
      row('new-b', 4, null),
      row('new-c', 3)
    ]

    const sorted = [...rows].sort(compareSentimentDrivers).map((entry) => entry.id)
    // 按 0 参与会是 old-a, old-b, new-a, new-b, new-c。
    expect(sorted).toEqual(['new-a', 'new-b', 'new-c', 'old-a', 'old-b'])
  })

  it('强度缺席不是 0 分：排在有值的后面，两边都缺席时保持稳定序', () => {
    const present = { id: 'present', publishedAt: '2026-12-08T00:00:00.000Z', strength: 1 }
    const absent = { id: 'absent', publishedAt: '2026-12-08T00:00:00.000Z' }
    expect([absent, present].sort(compareSentimentDrivers).map((entry) => entry.id)).toEqual(['present', 'absent'])
    expect([present, absent].sort(compareSentimentDrivers).map((entry) => entry.id)).toEqual(['present', 'absent'])
    const absent2 = { ...absent, id: 'absent-2' }
    expect(compareSentimentDrivers(absent, absent2)).toBe(0)
  })

  it('两边都有置信度时仍按 强度 × 置信度 比较，旧行行为不变', () => {
    const sorted = [...[
      { id: 'low', publishedAt: '2026-12-08T00:00:00.000Z', strength: 2, confidence: 50 },
      { id: 'high', publishedAt: '2026-12-08T00:00:00.000Z', strength: 5, confidence: 90 }
    ]].sort(compareSentimentDrivers).map((entry) => entry.id)
    expect(sorted).toEqual(['high', 'low'])
  })

  it('发布时间不同时仍然是发布时间优先，置信度不参与', () => {
    const sorted = [...[
      { id: 'older-high', publishedAt: '2026-12-07T00:00:00.000Z', strength: 5, confidence: 99 },
      { id: 'newer-null', publishedAt: '2026-12-08T00:00:00.000Z', strength: 1 }
    ]].sort(compareSentimentDrivers).map((entry) => entry.id)
    expect(sorted).toEqual(['newer-null', 'older-high'])
  })
})

describe('抽屉那一格：置信度缺失就不画', () => {
  it('有值才出百分比，缺值/坏值一律不出这一格（不拿 0% 或占位符顶上）', async () => {
    const { confidenceCellLabel } = await import('./newsSentimentDriverOrder')
    expect(confidenceCellLabel('置信', 78)).toBe('置信 78%')
    expect(confidenceCellLabel('置信', 0)).toBe('置信 0%')
    expect(confidenceCellLabel('置信', null)).toBeNull()
    expect(confidenceCellLabel('置信', undefined)).toBeNull()
    expect(confidenceCellLabel('置信', Number.NaN)).toBeNull()
  })
})
