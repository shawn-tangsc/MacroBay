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

  it('keeps a value that JSON cannot express as a rejection, and names where it is', () => {
    // 红证：`NaN` / `Infinity` / 类实例仍然是「生产者真出了错」，必须拒、而且**带路径**——
    // 只说一个码，事后要翻多少次日志才找得到是哪条读数（2026-12-07 那次就是这样）。
    const facts = [{
      factId: 'fact-guard', domain: 'cross-asset', metric: 'price-return-24h',
      value: Number.NaN, unit: 'percent', sourceId: 's', sourceLabel: 's', observedAt: AS_OF,
      asOf: AS_OF, freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: null
    }]
    expect(() => canonicalizeMarketAnalysisJson({ facts })).toThrow(/invalid-output-schema:facts\[0\]\.value=NaN/u)
    facts[0]!.value = 1.23
    expect(() => canonicalizeMarketAnalysisJson({ facts })).not.toThrow()
  })

  it('treats an explicit undefined as absent, because that is what the stored row will say', () => {
    // 2026-12-07 的反面：`undefined` 写成键与「没有这个键」在 JSON 里是同一件事（会被丢弃），
    // 所以哈希必须按落库后能读到的形状算，否则同一个快照两次哈希不一样。
    // 但**别因此就写 undefined**：读者看到的是落库后的形状，写成 undefined 只是让本地与库里两样。
    const withKey = [{ factId: 'f', value: 1, observedAt: undefined }]
    const withoutKey = [{ factId: 'f', value: 1 }]
    expect(canonicalizeMarketAnalysisJson({ facts: withKey })).toBe(canonicalizeMarketAnalysisJson({ facts: withoutKey }))
  })

  it('normalises negative zero, the boundary value that killed every dropdown run on 2026-12-07', () => {
    // `-0` 与 `0` 在 `Object.is` 下不同、在 JSON 里相同：读数经取负/四舍五入很容易得到 -0，
    // 把它当成「输出结构不合规」会让整条分析在冻结这一步死掉（快照一个字节没写、库里无运行行）。
    expect(canonicalizeMarketAnalysisJson({ value: -0 })).toBe(canonicalizeMarketAnalysisJson({ value: 0 }))
  })
})
