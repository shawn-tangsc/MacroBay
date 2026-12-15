import { describe, expect, it } from 'vitest'

import type { FearGreedSnapshotBucket } from '../../../contracts/intelligenceQueryContracts'
import {
  decideFearGreedIndexTrigger,
  decideFearGreedSkewTrigger,
  decideFearGreedTriggers,
  fearGreedTriggerPolicy
} from './fearGreedTriggerPolicy'

/**
 * 阈值是拍过口径的那一组数（用户 2026-11-28）：指数「跨档 且 |Δ|≥5 点」，或「|Δ|≥15 点不看档」。
 * 偏斜不是门，所以这里**没有**它的阈值。改一个数就必须有意改这条用例。
 */
it('pins the approved thresholds once, so a second copy cannot drift', () => {
  expect(fearGreedTriggerPolicy.index).toEqual({ bucketMovePoints: 5, absoluteFloorPoints: 15 })
  // 偏斜**是门**（用户 2026-12-03 翻案）：阈值同样只在这里出现一次。
  expect(fearGreedTriggerPolicy.skew).toEqual({ absolutePoints: 5, relativePercent: 20, minimumPercentDenominatorPoints: 1 })
  // 信号只在过线时才存在，所以恒 high（03 文档 §3 已拍）；不设中间档，`low` 只给「判不了」。
  expect(fearGreedTriggerPolicy.severity).toBe('high')
})

const index = (score: number, bucket: FearGreedSnapshotBucket, previousScore: number, previousBucket: FearGreedSnapshotBucket) =>
  ({ score, bucket, previousScore, previousBucket }) as const

it('fires the index rule only when a bucket boundary is crossed AND the move is at least five points', () => {
  // 24 极恐 → 29 恐惧：跨档 + 5 点，正好命中。
  expect(decideFearGreedIndexTrigger(index(29, 'fear', 24, 'extreme-fear'))?.matchedBy).toBe('bucket-and-points')
  // 24 → 28：跨档了，但只动 4 点，不跑——跨档本身不足以叫醒分析。
  expect(decideFearGreedIndexTrigger(index(28, 'fear', 24, 'extreme-fear'))).toBeUndefined()
  // 同档 14 点：没跨档，也不到 15 点底线。
  expect(decideFearGreedIndexTrigger(index(44, 'fear', 30, 'fear'))).toBeUndefined()
})

it('treats fifteen points as its own floor, with or without a bucket change', () => {
  // 同档 15 点：不看档也跑。
  expect(decideFearGreedIndexTrigger(index(45, 'fear', 30, 'fear'))?.matchedBy).toBe('points-floor')
  // 跨档且 ≥15 点：两把尺都成立，记「跨档+点数」——它比单纯点数更能解释这次为什么跑。
  expect(decideFearGreedIndexTrigger(index(20, 'extreme-fear', 40, 'fear'))?.matchedBy).toBe('bucket-and-points')
  // 边界就是边界：14.9 不跑。
  expect(decideFearGreedIndexTrigger(index(44.9, 'fear', 30, 'fear'))).toBeUndefined()
})

it('writes the four readings the conclusion quotes, all read from the policy', () => {
  const hit = decideFearGreedIndexTrigger(index(29, 'fear', 24, 'extreme-fear'))
  expect(hit?.values).toEqual({
    observedMove: 5,
    // 布尔是契约里的禁用形状：命中/未命中一律用 1/0 记。
    crossedBucket: 1,
    thresholdPoints: fearGreedTriggerPolicy.index.bucketMovePoints,
    absoluteFloorPoints: fearGreedTriggerPolicy.index.absoluteFloorPoints
  })
  const sameBucket = decideFearGreedIndexTrigger(index(30, 'fear', 45, 'fear'))
  expect(sameBucket?.values).toMatchObject({ observedMove: -15, crossedBucket: 0 })
  // 旧阈值 10 点不许再从任何一条命中里冒出来。
  expect(JSON.stringify(hit?.values)).not.toContain('10')
})

it('answers with at most one hit, and none when there is nothing to judge', () => {
  expect(decideFearGreedTriggers({ index: index(29, 'fear', 24, 'extreme-fear') })).toHaveLength(1)
  expect(decideFearGreedTriggers({ index: index(24, 'extreme-fear', 23, 'extreme-fear') })).toEqual([])
  expect(decideFearGreedTriggers({})).toEqual([])
})

describe('偏斜也参与触发（用户 2026-12-03 翻案，真数据 8.7→17.9）', () => {
  it('fires on the real 12-03 reading: +9.2 points', () => {
    const hit = decideFearGreedSkewTrigger({ points: 17.9, previousPoints: 8.7 })
    expect(hit?.matchedBy).toBe('skew-points')
    // 账本要成对写：读数 + 当时用的阈值。
    expect(hit?.values).toMatchObject({ observedRiskReversal: 17.9, thresholdPoints: 5 })
  })

  it('stays silent just under the line', () => {
    // 8.7 → 13.5 是 +4.8（不到 5 点），相对 +55% 会走相对那支 —— 所以夹具要让两支都不过线：
    // 前一日足够大（百分比不过 20%）且变化不到 5 点。
    // 前一日 30 点：+1.5 点（不到 5）且相对只有 5%（不到 20%）——两支都不过。
    expect(decideFearGreedSkewTrigger({ points: 31.5, previousPoints: 30 })).toBeUndefined()
  })

  it('fires on the relative arm, but only when the previous reading is big enough', () => {
    // 2.2 → 3.0 是 +36%，过 20% 那支。
    expect(decideFearGreedSkewTrigger({ points: 3, previousPoints: 2.2 })?.matchedBy).toBe('skew-relative')
    // 前一日 0.5 点：百分比是零附近的噪声，不判；点数也没到 5 → 安静。
    expect(decideFearGreedSkewTrigger({ points: 1.2, previousPoints: 0.5 })).toBeUndefined()
  })

  it('lets the skew alone wake the module — no index move needed', () => {
    // 用户看到的正是这一种：指数趴在 13 没动，偏斜 8.7→17.9。
    const hits = decideFearGreedTriggers({ skew: { points: 17.9, previousPoints: 8.7 } })
    expect(hits).toHaveLength(1)
    expect(hits[0]!.matchedBy).toBe('skew-points')
    expect(hits[0]!.values.observedRiskReversal).toBe(17.9)
  })

  it('keeps one reading per day when index and skew both cross', () => {
    // 两条同时过线只出一条命中——两条就意味同一天两份解读。
    const hits = decideFearGreedTriggers({
      index: { score: 42, bucket: 'neutral', previousScore: 13, previousBucket: 'extreme-fear' },
      skew: { points: 17.9, previousPoints: 8.7 }
    })
    expect(hits).toHaveLength(1)
    expect(hits[0]!.matchedBy).toBe('bucket-and-points')
  })
})
