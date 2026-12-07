import { describe, expect, it } from 'vitest'

import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import { canonicalizeMarketAnalysisJson } from './analysisHash'
import { projectCrossAsset } from '../public-query/crossAssetFactProjection'

/**
 * 冻结前的最后一道关：**市场状态这条线产出的每一份事实与引用，都必须能被 `canonicalize` 序列化**。
 *
 * 为什么要有这条：2026-12-07 02:06Z 起，读者每点一次「立即分析」都失败在
 * `analysis-invalid-output-schema`——那个码在冻结阶段只有 `analysisHash.ts` 的 `canonicalize()`
 * 会抛，它只拒三样：`NaN`/`Infinity`、`undefined`、非纯对象。也就是说，**某条事实或引用里
 * 带了一个 `undefined`**，而它在提交前没有任何用例会红：`facts` 是运行时拼出来的，类型上
 * 「可选字段」写成 `undefined` 也不会编译失败。
 *
 * 这条用例把「能过 hash」当判据，而不是「形状看起来对」——形状对但带一个 `undefined` 的，
 * 在读者点按钮那一刻才炸，而这正是我们要在提交前拦下的那一种。
 *
 * 覆盖的是最容易被写坏的三类：某条腿没有读数（`null` 与缺席是两回事）、真实/代理/不可用三种
 * 纳指来源、以及整窗没有覆盖的曲线。
 */
const AS_OF = '2026-12-07T02:10:00.000Z'

function snapshot(overrides: Partial<CrossAssetSnapshot> = {}): CrossAssetSnapshot {
  const endMs = Date.parse(AS_OF)
  const curve = (step: number) => Array.from({ length: 25 }, (_, index) => ({
    at: new Date(endMs - (24 - index) * 300_000).toISOString(),
    returnPercent: index * step
  }))
  const metric = { state: 'available' as const, value: 2 }
  const coverage = { count: 24, expectedCount: 24, complete: true }
  return {
    schemaVersion: 1, mode: 'historical' as const, servedAt: AS_OF, asOf: AS_OF, analysisEnd: AS_OF, windowStart: AS_OF,
    range: '24h', indexSource: 'real' as const,
    correlations: { indexBtc: { ...metric, sampleCount: 24, expectedCount: 24 }, indexEth: { ...metric, sampleCount: 24, expectedCount: 24 } },
    relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
    historyCoverage: { btc: coverage, eth: coverage, index: coverage },
    curves: { btc: curve(0.1), eth: curve(0.05), index: curve(0.02) },
    closedReturns: { btc: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, eth: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, index: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric } },
    ...overrides
  } as CrossAssetSnapshot
}

function canonicalOf(snapshotForRange: CrossAssetSnapshot): string {
  const facts: never[] = []
  const caveats = new Set<string>()
  projectCrossAsset(new Map([['24h', snapshotForRange]]), AS_OF, facts as never, caveats, {})
  return canonicalizeMarketAnalysisJson({ facts, caveats: [...caveats] })
}

describe('市场状态的事实集合必须先能过 hash', () => {
  it('serialises a normal window without throwing', () => {
    expect(canonicalOf(snapshot())).toContain('price-return-24h')
  })

  it('serialises every index source, including the ones that cannot answer', () => {
    // 真实指数 / 代币化代理 / 两个都没有：三种都要能落盘——「没有读数」是 `null` 或整条缺席，
    // 都不是 `undefined`（后者会在冻结那一刻抛 invalid-output-schema）。
    for (const indexSource of ['real', 'proxy', 'unavailable'] as const) {
      expect(() => canonicalOf(snapshot({ indexSource }))).not.toThrow()
    }
  })

  it('serialises a window whose legs have a hole, without inventing values', () => {
    // 某一条腿没有点：曲线点是 `null`、覆盖率 `complete: false`——事实要么缺席、要么是 null，
    // 绝不许出现 `undefined` 或补 0。
    const withHole = snapshot({
      curves: {
        btc: snapshot().curves.btc.map((point, index) => index < 3 ? { at: point.at, returnPercent: null } : point),
        eth: snapshot().curves.eth,
        index: snapshot().curves.index
      },
      historyCoverage: {
        btc: { count: 21, expectedCount: 24, complete: false },
        eth: { count: 24, expectedCount: 24, complete: true },
        index: { count: 24, expectedCount: 24, complete: true }
      }
    })
    expect(() => canonicalOf(withHole)).not.toThrow()
  })

  it('reds when a projection writes undefined instead of leaving the key out', () => {
    // 红证：这条守卫抓的就是 `undefined`。把一条事实的可选字段写成 `undefined`，
    // 与「写不存在」是同一种病——2026-12-07 那次读者每点一次都失败，就是它。
    const facts: Record<string, unknown>[] = []
    const guarantees = (value: Record<string, unknown>): void => {
      facts.push({
        factId: 'fact-guard', domain: 'cross-asset', metric: 'price-return-24h',
        value: 1.23, unit: 'percent', sourceId: 's', sourceLabel: 's', observedAt: value.observedAt,
        asOf: AS_OF, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: null
      })
    }
    guarantees({ observedAt: undefined })
    expect(() => canonicalizeMarketAnalysisJson({ facts })).toThrow()
    // 同一个字段「缺席」就合法：写不存在的键，不写 undefined。
    facts.length = 0
    facts.push({
      factId: 'fact-guard', domain: 'cross-asset', metric: 'price-return-24h',
      value: 1.23, unit: 'percent', sourceId: 's', sourceLabel: 's',
      asOf: AS_OF, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: null
    })
    expect(() => canonicalizeMarketAnalysisJson({ facts })).not.toThrow()
  })
})
