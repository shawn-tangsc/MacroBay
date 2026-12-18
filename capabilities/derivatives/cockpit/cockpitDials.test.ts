import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { registerSentimentBucketPolicy, sentimentBucketPolicy } from '../contracts/sentimentBucketPort'
import {
  sentimentBucket, sentimentFreshnessMs, volatility24hPct, volatilityDialFraction, volatilityPolicy
} from './cockpitDials'

/** 测试夹具：与 sentiment 能力的五档边界同值（24/49/50/74/100、tone 同上）。 */
const FIXTURE_SENTIMENT_POLICY = {
  minimum: 0,
  maximum: 100,
  buckets: [
    { maximum: 24, key: 'extreme-fear', tone: 'down' },
    { maximum: 49, key: 'fear', tone: 'down' },
    { maximum: 50, key: 'neutral', tone: 'flat' },
    { maximum: 74, key: 'greed', tone: 'up' },
    { maximum: 100, key: 'extreme-greed', tone: 'up' }
  ]
} as const
registerSentimentBucketPolicy(FIXTURE_SENTIMENT_POLICY)

/**
 * 两只表的读数（2026-12-08 架构师定）。夹具都是**收盘价序列**，不是编的读数。
 * 守卫两条：波动率只有一个实现；驾驶舱目录不出现五档边界与量程字面量。
 */
const closesOf = (count: number, stepPercent = 0.1): number[] => {
  let price = 100
  return Array.from({ length: count }, () => {
    price *= 1 + stepPercent / 100
    return price
  })
}

const cockpitDir = resolve(process.cwd(), 'capabilities/derivatives/cockpit')
const sourceFiles = (dir: string): readonly string[] => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name)
  if (statSync(full).isDirectory()) return sourceFiles(full)
  return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [full] : []
})

describe('波动率（24h 实现波动率，% 不年化）', () => {
  it('正常：96 根收盘价算出百分数，两位小数，量程与覆盖根数一起给', () => {
    const read = volatility24hPct(closesOf(97))
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.bars).toBe(97)
    expect(read.expectedBars).toBe(96)
    // 每天恒定 +0.1% 的路径：σ(ln 收益) ≈ 0，折算后接近 0 但必须是非负数且两位小数。
    expect(read.vol24hPct).toBeGreaterThanOrEqual(0)
    expect(Number(read.vol24hPct.toFixed(2))).toBe(read.vol24hPct)
  })

  it('不足 90 根：coverage-incomplete，并带上实际根数（界面写「覆盖 93/96」）', () => {
    const read = volatility24hPct(closesOf(89))
    expect(read).toMatchObject({ state: 'unavailable', failureCode: 'coverage-incomplete', bars: 89, expectedBars: 96 })
    // 刚好 90 根就出数（下限是 90，不是 96）。
    expect(volatility24hPct(closesOf(90)).state).toBe('available')
  })

  it('0 根是 empty；出现 ≤0 是 shape-rejected（数据坏了 ≠ 没读到）', () => {
    expect(volatility24hPct([])).toEqual({ state: 'empty' })
    expect(volatility24hPct(closesOf(96).map((price, index) => (index === 3 ? 0 : price))))
      .toMatchObject({ state: 'unavailable', failureCode: 'shape-rejected' })
  })

  it('量程与分区从 policy 取：超出 8% 时表针钳在末端，数字仍印真值', () => {
    expect(volatilityPolicy.displayMaxPct).toBe(8)
    expect(volatilityPolicy.zoneEdgesPct).toEqual([2, 4])
    expect(volatilityDialFraction(4)).toBeCloseTo(0.5, 6)
    expect(volatilityDialFraction(12)).toBe(1)
    expect(volatilityDialFraction(-1)).toBe(0)
  })
})

describe('情绪（日频，五档边界只从 policy 取）', () => {
  it('五档按 policy.buckets 落档，tones 跟着 policy 走', () => {
    expect(sentimentBucket(10)).toMatchObject({ bucket: 'extreme-fear', tone: 'down' })
    expect(sentimentBucket(24)).toMatchObject({ bucket: 'extreme-fear' })
    expect(sentimentBucket(49)).toMatchObject({ bucket: 'fear' })
    expect(sentimentBucket(50)).toMatchObject({ bucket: 'neutral', tone: 'flat' })
    expect(sentimentBucket(74)).toMatchObject({ bucket: 'greed', tone: 'up' })
    expect(sentimentBucket(100)).toMatchObject({ bucket: 'extreme-greed' })
    // 边界值越界或非整数 → 判不出，不四舍五入糊过去。
    expect(sentimentBucket(101)).toBeUndefined()
    expect(sentimentBucket(-1)).toBeUndefined()
    expect(sentimentBucket(50.5)).toBeUndefined()
  })

  it('新鲜度用 36 小时（日频），不是分段表里那档 4 小时', () => {
    expect(sentimentFreshnessMs).toBe(36 * 60 * 60 * 1_000)
  })
})

describe('守卫：口径只有一处', () => {
  it('驾驶舱目录不出现五档边界与量程字面量', () => {
    // 真正的坏形状是「驾驶舱自己重写一遍五档边界」：出现这五个数连写就判红。
    const rewrittenBuckets = /24\s*,\s*49\s*,\s*50\s*,\s*74\s*,\s*100/
    const offenders = sourceFiles(cockpitDir).filter((file) => rewrittenBuckets.test(readFileSync(file, 'utf8')))
    expect(offenders, `这些文件写了档位字面量：${offenders.join(', ')}`).toEqual([])
  })

  it('波动率只有一个实现：目录里唯一一处 volatility24hPct 定义', () => {
    const definitions = sourceFiles(cockpitDir).filter((file) => /export function volatility24hPct\b/.test(readFileSync(file, 'utf8')))
    expect(definitions).toHaveLength(1)
    expect(definitions[0]!.endsWith('cockpitDials.ts')).toBe(true)
  })

  it('五档键由注入 policy 决定（防止驾驶舱另写一套档名）', () => {
    expect(sentimentBucketPolicy().buckets.map((bucket) => bucket.key))
      .toEqual(['extreme-fear', 'fear', 'neutral', 'greed', 'extreme-greed'])
  })
})
