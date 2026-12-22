import { describe, expect, it } from 'vitest'

import type { CrossAssetRange, CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import type { AgentFact, AnalysisDomain } from '@capabilities/briefing/browser'
import { crossAssetAnalysisWindowPolicy } from '@capabilities/market-watch/browser'
import type { MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import { projectCrossAsset } from '@capabilities/market-watch'

const asOf = '2026-10-13T15:50:00.000Z'

/** A snapshot whose curves actually carry the returns the windows look back over. */
function snapshot(range: CrossAssetRange, overrides: Partial<CrossAssetSnapshot> = {}): CrossAssetSnapshot {
  const end = Date.parse(asOf)
  const stepMs = range === '7d' ? 3_600_000 : 300_000
  const length = range === '1h' ? 13 : range === '24h' ? 289 : 169
  const curve = (perStep: number) => Array.from({ length }, (_, index) => ({
    at: new Date(end - (length - 1 - index) * stepMs).toISOString(),
    // A steady climb, so the return over N points back is exactly N * perStep.
    returnPercent: index * perStep
  }))
  const metric = { state: 'available' as const, value: 2 }
  const perAsset = <T,>(btc: T, eth: T, index: T) => ({ btc, eth, index })
  return {
    schemaVersion: 1, mode: 'historical', servedAt: asOf, asOf, range,
    analysisEnd: asOf, windowStart: new Date(end - (length - 1) * stepMs).toISOString(),
    historyCoverage: perAsset({ count: length, expectedCount: length, complete: true }, { count: length, expectedCount: length, complete: true }, { count: length, expectedCount: length, complete: true }),
    curves: perAsset(curve(0.1), curve(0.05), curve(0.02)),
    closedReturns: perAsset({ '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }),
    correlations: { indexBtc: { state: 'unavailable', reason: 'missing', sampleCount: 0, expectedCount: 288 }, indexEth: { state: 'unavailable', reason: 'missing', sampleCount: 0, expectedCount: 288 } },
    relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
    // The licensed index answers the row in these fixtures; the proxy leg has its own case below.
    indexSource: 'real' as const,
    ...overrides
  } as CrossAssetSnapshot
}

function project(snapshots: ReadonlyMap<CrossAssetRange, CrossAssetSnapshot>) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>> = {}
  projectCrossAsset(snapshots, asOf, facts, caveats, observations)
  return { facts: facts.filter(entry => entry.domain === 'cross-asset'), caveats, observation: observations['cross-asset']! }
}

/** The fact's identity suffix is its window (`${range}-${horizon}`); the rest of the id is internal. */
function factFor(facts: readonly AgentFact[], subject: string, suffix: string) {
  return facts.find(entry => entry.subject === subject && entry.factId.endsWith(`-${suffix}`))
}

function allRanges(): Map<CrossAssetRange, CrossAssetSnapshot> {
  return new Map([['1h', snapshot('1h')], ['24h', snapshot('24h')], ['7d', snapshot('7d')]])
}

describe('projectCrossAsset', () => {
  it('reports every price window the verifier checks, plus the relative return, as comparable', () => {
    const { facts, observation } = project(allRanges())

    const priceMetrics = facts.filter(entry => entry.metric.startsWith('price-return'))
    // One fact per window per asset, plus the index row's 24h close: eleven in total, all comparable.
    expect(priceMetrics).toHaveLength(11)
    for (const asset of ['BTC', 'ETH', 'USTEC'] as const) {
      const windows = asset === 'USTEC' ? ['24h-24h'] : ['1h-15m', '24h-2h', '24h-8h', '24h-24h', '7d-3d']
      for (const suffix of windows) expect(factFor(priceMetrics, asset, suffix), `${asset} ${suffix}`).toBeDefined()
    }
    expect(priceMetrics.every(entry => entry.comparability === 'comparable' && entry.unit === 'percent')).toBe(true)
    // The window must be readable from the fact itself, not only from its internal id.
    expect(priceMetrics.map(entry => entry.metric).sort()).toEqual([
      'price-return-15m', 'price-return-15m', 'price-return-24h', 'price-return-24h', 'price-return-24h',
      'price-return-2h', 'price-return-2h', 'price-return-3d', 'price-return-3d',
      'price-return-8h', 'price-return-8h'
    ])
    // 2h reads 24 points back on a 0.1/step curve; 8h reads 96; 15m reads 3; the 24h close is the metric.
    expect(factFor(facts, 'BTC', '24h-2h')?.value).toBeCloseTo(2.4)
    expect(factFor(facts, 'BTC', '24h-8h')?.value).toBeCloseTo(9.6)
    expect(factFor(facts, 'BTC', '1h-15m')?.value).toBeCloseTo(0.3)
    expect(factFor(facts, 'BTC', '24h-24h')?.value).toBe(2)
    expect(observation).toMatchObject({ queryState: 'available' })
  })

  it('derives the relative return exactly as the verifier does, and never inverted', () => {
    const { facts } = project(allRanges())
    const relative = facts.find(entry => entry.metric.startsWith('relative-return'))

    // BTC 2h (+2.4 over 24 points at 0.1) minus ETH 2h (+1.2 at 0.05) = +1.2, i.e. BTC stronger.
    expect(relative).toMatchObject({ subject: 'btc-vs-eth', unit: 'percent', comparability: 'comparable' })
    expect(relative?.value).toBeCloseTo(1.2)
  })

  it('refuses to compare a number whose coverage is incomplete', () => {
    const incomplete = snapshot('24h', {
      historyCoverage: { btc: { count: 288, expectedCount: 289, complete: false }, eth: { count: 289, expectedCount: 289, complete: true }, index: { count: 289, expectedCount: 289, complete: true } }
    })
    const { facts, caveats } = project(new Map([['24h', incomplete]]))

    expect(factFor(facts, 'BTC', '24h-2h')?.comparability).toBe('not-comparable')
    expect(factFor(facts, 'ETH', '24h-2h')?.comparability).toBe('comparable')
    // The relative return mixes both sides, so one incomplete leg makes it not comparable.
    expect(facts.find(entry => entry.metric.startsWith('relative-return'))?.comparability).toBe('not-comparable')
    expect([...caveats]).toContain('not-comparable')
  })

  it('does not produce price facts for a source whose bars are off the contract grid', () => {
    // 真实纳指只有十五分钟一根：24h 窗口按五分钟网格数永远是 0/289，而它「2 小时」的 24 个点在它
    // 身上是 6 小时——那不是 2 小时收益。准入拆开可比性之后这类读数会变得可引用，所以不产出。
    const end = Date.parse(asOf)
    const fifteenMinute = Array.from({ length: 97 }, (_, index) => ({
      at: new Date(end - (96 - index) * 900_000).toISOString(),
      returnPercent: index * 0.08
    }))
    // 一条来源一个节拍：十五分钟一根时，三条腿一起不合格，一条价格事实都不产出。
    const coarse = snapshot('24h', { curves: { btc: fifteenMinute, eth: fifteenMinute, index: fifteenMinute } as never })
    const { facts } = project(new Map([['24h', coarse]]))

    // 指数那条 24 小时收盘收益不再以「24 小时价格收益」的身份出现（0/289 的那个来源）。
    expect(facts.find(entry => entry.subject === 'USTEC' && entry.metric === 'price-return-24h')).toBeUndefined()
    expect(facts.some(entry => entry.subject === 'USTEC')).toBe(false)
    // 曲线窗口也一样：24 个点在十五分钟一根的曲线上是 6 小时，不是 2 小时。
    expect(facts.filter(entry => entry.metric.startsWith('price-return'))).toHaveLength(0)
  })

  it('keeps producing the same price facts for a source on the contract grid', () => {
    // 对照：五分钟一根的正常来源，四个窗口一条不少（同一条判据，不许把好来源一起关掉）。
    const { facts } = project(allRanges())
    const priceMetrics = facts.filter(entry => entry.metric.startsWith('price-return'))
    expect(priceMetrics).toHaveLength(11)
    expect(factFor(priceMetrics, 'BTC', '24h-2h')).toBeDefined()
    expect(factFor(priceMetrics, 'BTC', '24h-8h')).toBeDefined()
    expect(factFor(priceMetrics, 'USTEC', '24h-24h')).toBeDefined()
  })

  it('names the real index as the subject of its fact and states the session limit that comes with it', () => {
    const { facts, caveats } = project(allRanges())

    const indexFact = factFor(facts, 'USTEC', '24h-24h')
    expect(indexFact).toMatchObject({ sourceId: 'realmarketapi-market', comparability: 'comparable' })
    // The instrument cannot explain a move made while its market was shut, and the caveat says so
    // rather than leaving the model to discover it from a flat curve.
    expect([...caveats]).toContain('us-cash-session')
    expect([...caveats]).not.toContain('tokenized-index-proxy')
  })

  it('names the tokenised proxy as the subject when it is the leg that answered the row', () => {
    const { facts, caveats } = project(new Map([['24h', snapshot('24h', { indexSource: 'proxy' })]]))
    const indexFact = factFor(facts, 'QQQUSDT', '24h-24h')

    expect(indexFact).toMatchObject({ sourceId: 'binance-futures-positioning' })
    // The caveat is what keeps a synthetic perpetual from being read as the standard index.
    expect([...caveats]).toContain('tokenized-index-proxy')
    expect([...caveats]).not.toContain('us-cash-session')
  })

  it('contributes no index fact at all when neither leg answered the row', () => {
    const { facts } = project(new Map([['24h', snapshot('24h', { indexSource: 'unavailable' })]]))
    expect(facts.some(entry => entry.subject === 'USTEC' || entry.subject === 'QQQUSDT')).toBe(false)
  })

  it('reads the proxy leg over the same multi-day windows as crypto, and the licensed index over none', () => {
    // 2026-12-14 真机（周档 `mi-ar-3dede523`）：模型只拿到「QQQUSDT 24 小时 -0.18%」，于是过去三天判不出。
    // 代币化代理 24/7 连续成交、网格与契约一致，点数就是时间；真指数是场次曲线，同样的点数在它身上
    // 是另一段时间，所以它照旧只读已发布的 24 小时收盘。
    // 代币化代理是同一档快照里的一条腿：24 小时与 7 天两档都标着 proxy。
    const proxy = project(new Map([
      ['1h', snapshot('1h', { indexSource: 'proxy' })],
      ['24h', snapshot('24h', { indexSource: 'proxy' })],
      ['7d', snapshot('7d', { indexSource: 'proxy' })]
    ]))
    expect(factFor(proxy.facts, 'QQQUSDT', '7d-3d'), 'proxy 3d').toBeDefined()
    expect(factFor(proxy.facts, 'QQQUSDT', '24h-24h'), 'proxy 24h close').toBeDefined()
    // 24 小时只出现一次：曲线窗口不覆盖收盘那一档。
    expect(proxy.facts.filter(entry => entry.subject === 'QQQUSDT' && entry.metric === 'price-return-24h')).toHaveLength(1)

    const real = project(allRanges())
    expect(factFor(real.facts, 'USTEC', '7d-3d'), 'licensed index has no curve window').toBeUndefined()
    expect(real.facts.filter(entry => entry.subject === 'USTEC').map(entry => entry.metric)).toEqual(['price-return-24h'])
  })

  it('measures every curve window from the last close it actually has, not from an empty grid endpoint', () => {
    // 2026-12-14 真机（`mi-ar-e7f66ac6`，22:55）：分析边界 14:55:16，最后一根 K 到 14:56:36 才落库，
    // 于是网格末点 14:55 的 returnPercent 是 null。旧写法取 `curve.at(-1)` 拿到空点，
    // 15m/2h/8h/3d 与相对强弱一起消失，只剩 24 小时收盘收益——正是用户看到「这些读数这次没给到」。
    const blankEnd = (range: CrossAssetRange) => {
      const base = snapshot(range)
      const blank = <T,>(curve: readonly T[]) => [...curve.slice(0, -1), { ...(curve.at(-1) as object), returnPercent: null }]
      return { ...base, curves: { btc: blank(base.curves.btc), eth: blank(base.curves.eth), index: blank(base.curves.index) } } as unknown as CrossAssetSnapshot
    }
    const { facts, observation } = project(new Map([
      ['1h', blankEnd('1h')], ['24h', blankEnd('24h')], ['7d', blankEnd('7d')]
    ]))

    for (const suffix of ['1h-15m', '24h-2h', '24h-8h', '7d-3d']) {
      expect(factFor(facts, 'BTC', suffix), `BTC ${suffix}`).toBeDefined()
    }
    expect(facts.some(entry => entry.metric === 'relative-return-2h')).toBe(true)
    // 观测时刻是那一根自己的时刻，不是网格末尾——读者要能看出这个数截至哪一根。
    const second = snapshot('24h').curves.btc.at(-2)!
    expect(factFor(facts, 'BTC', '24h-2h')?.observedAt).toBe(second.at)
    expect(observation).toMatchObject({ queryState: 'available' })
  })

  it('leaves the domain not-comparable when nothing usable was read, instead of throwing', () => {
    const { facts, caveats, observation } = project(new Map())
    expect(facts).toEqual([])
    expect(observation).toMatchObject({ queryState: 'not-comparable', factCount: 0 })
    expect([...caveats]).toContain('not-comparable')
  })

  it('ignores a snapshot that is not a frozen observation at this as-of', () => {
    const future = snapshot('1h', { asOf: '2026-10-13T16:00:00.000Z' })
    const current = snapshot('1h', { mode: 'current' })
    const { facts, observation } = project(new Map([['1h', future], ['24h', current]]))
    expect(facts).toEqual([])
    expect(observation).toMatchObject({ queryState: 'not-comparable' })
  })

  it('covers exactly the windows the shared policy names, and nothing else', () => {
    const { facts } = project(allRanges())
    const suffixes = new Set(facts.filter(entry => entry.metric.startsWith('price-return') && entry.subject === 'BTC')
      .map(entry => `${crossAssetAnalysisWindowPolicy.priceReturns.find(window => entry.factId.endsWith(`${window.range}-${window.horizon}`))?.horizon}`))
    expect([...suffixes].sort()).toEqual([...crossAssetAnalysisWindowPolicy.priceReturns.map(window => window.horizon)].sort())
    // No fact may cite a window the policy does not define (a stray horizon would look checkable).
    for (const entry of facts) {
      const suffix = crossAssetAnalysisWindowPolicy.priceReturns.some(window => entry.factId.endsWith(`${window.range}-${window.horizon}`) || entry.factId.endsWith(`${crossAssetAnalysisWindowPolicy.relativeReturn.range}-${crossAssetAnalysisWindowPolicy.relativeReturn.horizon}`))
      expect(suffix, entry.factId).toBe(true)
    }
  })
})
