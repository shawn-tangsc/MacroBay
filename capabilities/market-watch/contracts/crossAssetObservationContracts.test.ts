import { describe, expect, it, vi } from 'vitest'
import { crossAssetMethods, parseCrossAssetInput, parseCrossAssetSnapshot } from '@capabilities/market-watch/browser'

const now = Date.parse('2026-09-14T12:00:00.000Z')
const snapshot = () => {
  const metric = { state: 'unavailable', reason: 'missing' }
  const perAsset = (build: () => unknown) => ({ index: build(), btc: build(), eth: build() })
  return { schemaVersion: 1, mode: 'historical', servedAt: new Date(now).toISOString(), asOf: new Date(now).toISOString(), range: '1h',
    analysisEnd: new Date(now).toISOString(), windowStart: new Date(now - 3_600_000).toISOString(),
    historyCoverage: perAsset(() => ({ count: 0, expectedCount: 13, complete: false })),
    curves: perAsset(() => Array.from({ length: 13 }, (_, i) => ({ at: new Date(now - (12 - i) * 300_000).toISOString(), returnPercent: null }))),
    closedReturns: perAsset(() => ({ '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric })),
    correlations: { indexBtc: { ...metric, sampleCount: 0, expectedCount: 288 }, indexEth: { ...metric, sampleCount: 0, expectedCount: 288 } },
    relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
    indexSource: 'unavailable' }
}

const reading = () => ({
  state: 'judged', window: '24h', scenario: 'risk-off',
  legs: [
    { leg: 'dxy', direction: 'up', returnPercent: 0.42 }, { leg: 'gold', direction: 'up', returnPercent: 0.86 },
    { leg: 'index', direction: 'down', returnPercent: -1.12 }, { leg: 'btc', direction: 'down', returnPercent: -1.84 }
  ],
  refuted: [{ scenario: 'discount-rate', leg: 'gold' }],
  correlation: { state: 'available', value: 0.68, sampleCount: 288, expectedCount: 288, window: '24h', interval: '5m' },
  relativeReturns: { btcMinusIndex: -0.72, ethMinusBtc: -0.47 }, notices: ['index-proxy']
})


/** 24 小时窗口的合法快照：判读只在 24H 成立，已判定的用例必须建在它上面。 */
const snapshot24h = () => {
  const metric = { state: 'unavailable', reason: 'missing' }
  const perAsset = (build: () => unknown) => ({ index: build(), btc: build(), eth: build() })
  const start = now - 288 * 300_000
  return { schemaVersion: 1, mode: 'historical', servedAt: new Date(now).toISOString(), asOf: new Date(now).toISOString(), range: '24h',
    analysisEnd: new Date(now).toISOString(), windowStart: new Date(start).toISOString(),
    historyCoverage: perAsset(() => ({ count: 289, expectedCount: 289, complete: true })),
    curves: perAsset(() => Array.from({ length: 289 }, (_, index) => ({ at: new Date(start + index * 300_000).toISOString(), returnPercent: null }))),
    closedReturns: perAsset(() => ({ '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric })),
    correlations: { indexBtc: { ...metric, sampleCount: 0, expectedCount: 288 }, indexEth: { ...metric, sampleCount: 0, expectedCount: 288 } },
    relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
    indexSource: 'unavailable' }
}

describe('the cross-market reading on the wire (design 142)', () => {
  it('accepts a reading, and keeps accepting a snapshot from a main process that has none', () => {
    // `reading` is optional exactly like `macroCurves`: an older main process must not invalidate the block.
    expect(parseCrossAssetSnapshot(snapshot())).toBeDefined()
    const withReading = { ...snapshot24h(), reading: reading() }
    expect(parseCrossAssetSnapshot(withReading)).toEqual(withReading)
    expect(parseCrossAssetSnapshot({ ...snapshot(), reading: { state: 'undetermined', reason: 'no-match', refuted: [] } })).toBeDefined()
    expect(parseCrossAssetSnapshot({ ...snapshot(), reading: { state: 'undetermined', reason: 'legs-missing', leg: 'gold', refuted: [] } })).toBeDefined()
  })

  it('refuses a judged reading whose window disagrees with the snapshot it rides on', () => {
    // 判读是 24 小时的陈述：挂在 1H 快照上就又是一次混周期（设计 142 §3.3/H1）。
    expect(parseCrossAssetSnapshot({ ...snapshot(), reading: reading() })).toBeUndefined()
  })

  it('carries the four legs only where they explain a "no scenario fits", never for a missing leg', () => {
    const legs = [
      { leg: 'dxy', direction: 'flat', returnPercent: -0.01 }, { leg: 'gold', direction: 'flat', returnPercent: 0.27 },
      { leg: 'index', direction: 'up', returnPercent: 0.52 }, { leg: 'btc', direction: 'flat', returnPercent: 0.54 }
    ]
    const noMatch = { state: 'undetermined', reason: 'no-match', refuted: [], legs }
    expect(parseCrossAssetSnapshot({ ...snapshot(), reading: noMatch })).toBeDefined()
    // 缺腿/停更时不存在完整腿集：带 legs 的载荷是伪造或 bug。
    expect(parseCrossAssetSnapshot({ ...snapshot(), reading: { ...noMatch, reason: 'legs-missing', leg: 'gold' } })).toBeUndefined()
    // 形状本身也要合法：少一条、顺序错、方向非法、数值非有限，各拒一次。
    for (const broken of [legs.slice(0, 3), [legs[1], legs[0], legs[2], legs[3]],
      legs.map((leg, index) => index === 0 ? { ...leg, direction: 'sideways' } : leg),
      legs.map((leg, index) => index === 0 ? { ...leg, returnPercent: Number.NaN } : leg)])
      expect(parseCrossAssetSnapshot({ ...snapshot(), reading: { ...noMatch, legs: broken } })).toBeUndefined()
  })

  it('refuses a reading that contradicts itself', () => {
    // 被判定的剧本不能同时出现在"不像"里，同一条腿也不能重复列出——此前这些都会被接受（评审 ④）。
    const contradictory = { ...reading(), refuted: [{ scenario: 'risk-off', leg: 'dxy' }] }
    expect(parseCrossAssetSnapshot({ ...snapshot24h(), reading: contradictory })).toBeUndefined()
    const duplicated = { ...reading(), refuted: [{ scenario: 'discount-rate', leg: 'gold' }, { scenario: 'discount-rate', leg: 'gold' }] }
    expect(parseCrossAssetSnapshot({ ...snapshot24h(), reading: duplicated })).toBeUndefined()
  })

  it('rejects a reading whose ids, numbers or length are outside the policy', () => {
    const cases = [
      { ...reading(), scenario: 'melt-up' },
      { ...reading(), window: '1h' },
      { ...reading(), legs: reading().legs.map((leg, index) => index === 0 ? { ...leg, direction: 'sideways' } : leg) },
      { ...reading(), legs: reading().legs.map((leg, index) => index === 0 ? { ...leg, returnPercent: Number.NaN } : leg) },
      { ...reading(), refuted: Array.from({ length: 4 }, () => ({ scenario: 'risk-on', leg: 'dxy' })) },
      { ...reading(), correlation: { ...reading().correlation, interval: '15m' } },
      { ...reading(), correlation: { state: 'available', value: 0.5, sampleCount: 12, expectedCount: 288, window: '24h', interval: '5m' } },
      { ...reading(), notices: ['moon-phase'] },
      { ...reading(), relativeReturns: { btcMinusIndex: Number.POSITIVE_INFINITY, ethMinusBtc: null } },
      { state: 'undetermined', reason: 'probably' }
    ]
    for (const value of cases) expect(parseCrossAssetSnapshot({ ...snapshot(), reading: value })).toBeUndefined()
  })
})

describe('cross-asset strict snapshot boundary', () => {
  it('rejects an available correlation below the 231 paired-return threshold', () => {
    const input = snapshot()
    input.correlations.indexBtc = { state: 'available', value: .5, sampleCount: 230, expectedCount: 288 } as never
    expect(parseCrossAssetSnapshot(input)).toBeUndefined()
  })

  it('accepts bounded current tails and fixed observation keys but rejects historical live facts', () => {
    const historical = snapshot()
    const current = { ...historical, mode: 'current', servedAt: new Date(now + 1000).toISOString(), asOf: new Date(now + 1000).toISOString(),
      indexSource: 'proxy',
      sourceState: 'live', quotes: { index: { state: 'live', price: '103', tradedAtMs: now + 1000, receivedAtMs: now + 1000 }, btc: { state: 'missing' }, eth: { state: 'missing' } },
      marketState: { index: 'open', btc: 'open', eth: 'open' },
      lastClosed: { index: { at: new Date(now).toISOString(), close: '103' }, btc: { at: new Date(now).toISOString(), close: '1' }, eth: { at: new Date(now).toISOString(), close: '1' } },
      forming: { index: { at: new Date(now + 1000).toISOString(), returnPercent: 1 }, btc: null, eth: null } }
    current.curves.index = (current.curves.index as { at: string; returnPercent: number | null }[]).map(point => ({ ...point, returnPercent: 0 }))
    expect(parseCrossAssetSnapshot(current)).toEqual(current)
    expect(parseCrossAssetSnapshot({ ...current, curves: snapshot().curves })).toBeUndefined()
    expect(parseCrossAssetSnapshot({ ...current, sourceState: 'stale' })).toBeUndefined()
    // 退休字段不能再被悄悄接受：`exact` 只认清单里的字段，多一个就整包拒收。
    expect(parseCrossAssetSnapshot({ ...historical, observationKey: { indexBtc: 'up', ethBtc: 'flat' } })).toBeUndefined()
    expect(parseCrossAssetSnapshot({ ...current, forming: { ...current.forming, index: { at: new Date(now + 300_000).toISOString(), returnPercent: 1 } } })).toBeUndefined()
  })

  it('requires the exact UTC grid, complete positional arrays and coherent analysis times', () => {
    const offGrid = snapshot()
    ;(offGrid.curves.index as { at: string }[])[1].at = new Date(now - 3_300_000 + 1).toISOString()
    expect(parseCrossAssetSnapshot(offGrid)).toBeUndefined()
    expect(parseCrossAssetSnapshot({ ...snapshot(), analysisEnd: new Date(now + 300_000).toISOString() })).toBeUndefined()
    const missingPosition = snapshot()
    ;(missingPosition.curves.index as unknown[]).pop()
    expect(parseCrossAssetSnapshot(missingPosition)).toBeUndefined()
  })
  it('accepts a bounded historical projection and returns a detached copy', () => {
    const input = snapshot()
    const result = parseCrossAssetSnapshot(input)
    expect(result).toEqual(input)
    expect(result).not.toBe(input)
  })

  it('rejects unknown nested fields, nonfinite metrics, excess points, and live fields in historical mode', () => {
    const secret = { ...snapshot(), header: 'private' }
    expect(parseCrossAssetSnapshot(secret)).toBeUndefined()
    expect(parseCrossAssetSnapshot({ ...snapshot(), quotes: {} })).toBeUndefined()
    const invalid = snapshot()
    invalid.relativeReturns.btcMinusIndex = { state: 'available', value: Infinity } as never
    expect(parseCrossAssetSnapshot(invalid)).toBeUndefined()
    const extra = snapshot()
    extra.correlations.indexBtc = { ...extra.correlations.indexBtc, rawBody: 'private' } as never
    expect(parseCrossAssetSnapshot(extra)).toBeUndefined()
    const excessive = snapshot()
    excessive.curves = { index: Array(290).fill({ at: new Date(now).toISOString(), returnPercent: 0 }), btc: [], eth: [] }
    expect(parseCrossAssetSnapshot(excessive)).toBeUndefined()
  })
})
describe('cross-asset IPC input boundary', () => {
  it('exposes only the eight product-owned methods and accepts their exact shapes', () => {
    expect(Object.keys(crossAssetMethods)).toEqual(['acquire', 'renew', 'release', 'refresh', 'getSourceConfiguration', 'testInterface', 'cancelInterfaceTest', 'query'])
    for (const key of ['acquire', 'getSourceConfiguration', 'testInterface', 'cancelInterfaceTest'] as const) expect(parseCrossAssetInput(crossAssetMethods[key], {}, now)).toEqual({})
    for (const key of ['renew', 'release', 'refresh'] as const) {
      expect(parseCrossAssetInput(crossAssetMethods[key], { leaseId: 'b5acb2b7-86ca-424b-bb11-084ed0bfa1ee' }, now)).toEqual({ leaseId: 'b5acb2b7-86ca-424b-bb11-084ed0bfa1ee' })
    }
    expect(parseCrossAssetInput('intelligence.crossAsset.setEnabled', { enabled: false }, now)).toBeUndefined()
    expect(parseCrossAssetInput('intelligence.crossAsset.getExchangeConfiguration', {}, now)).toBeUndefined()
    expect(parseCrossAssetInput(crossAssetMethods.query, { range: '24h' }, now)).toEqual({ range: '24h' })
    expect(parseCrossAssetInput(crossAssetMethods.query, { range: '7d', asOf: '2026-09-14T11:00:00.000Z' }, now))
      .toEqual({ range: '7d', asOf: '2026-09-14T11:00:00.000Z' })
    // A past window can also be answered by the newest known version of each bar — the calendar card's
    // ±30 minutes needs it, because the bar closing at +30 is ingested after the instant it asks from.
    expect(parseCrossAssetInput(crossAssetMethods.query,
      { range: '24h', asOf: '2026-09-14T11:00:00.000Z', knowledge: 'latest' }, now))
      .toEqual({ range: '24h', asOf: '2026-09-14T11:00:00.000Z', knowledge: 'latest' })
  })

  it.each([
    ['query', { range: '1h', url: 'forbidden' }], ['query', { range: '1h', endMs: now }],
    ['query', { range: '1h', symbol: 'BTCUSDT' }], ['query', { range: 'all' }],
    ['query', { range: '1h', asOf: '2026-09-14T12:00:00.001Z' }],
    ['query', { range: '1h', asOf: '2026-02-30T12:00:00.000Z' }],
    ['query', { range: '1h', asOf: '2026-09-14T12:00:00+00:00' }],
    // A version rule without a window end says nothing: a current query already reads the newest.
    ['query', { range: '1h', knowledge: 'latest' }],
    ['query', { range: '1h', asOf: '2026-09-14T11:00:00.000Z', knowledge: 'as-known-then' }],
    ['acquire', { header: {} }], ['renew', { leaseId: 'x'.repeat(129) }],
    ['refresh', { leaseId: '' }], ['release', { leaseId: 12 }], ['setEnabled', { enabled: 1 }]
  ])('rejects invalid %s input', (method, value) => {
    expect(parseCrossAssetInput(`intelligence.crossAsset.${method}`, value, now)).toBeUndefined()
  })

  it('rejects unknown methods, prototypes, symbols and accessors without running getters', () => {
    const getter = vi.fn(() => '1h')
    expect(parseCrossAssetInput('intelligence.crossAsset.arbitrary', {}, now)).toBeUndefined()
    expect(parseCrossAssetInput(crossAssetMethods.query, { get range() { return getter() } }, now)).toBeUndefined()
    expect(parseCrossAssetInput(crossAssetMethods.query, Object.create({ range: '1h' }), now)).toBeUndefined()
    expect(parseCrossAssetInput(crossAssetMethods.query, { range: '1h', [Symbol('hidden')]: 1 }, now)).toBeUndefined()
    expect(getter).not.toHaveBeenCalled()
  })
})

/**
 * 每一行"最后一根已收盘的 K 线"——2026-11-05 起两种模式都带。
 *
 * 之前它只属于 current：日报永远带截止时刻，所以拿到的永远是 historical，那一行就没有价格可印。
 * 下面四条反向夹具是"只放开这一个字段、没把校验放宽"的证明。
 */
describe('the row’s last closed bar (both modes)', () => {
  const iso = new Date(now).toISOString()
  const bars = () => ({ index: { at: iso, close: '23100.5' }, btc: { at: iso, close: '61234.25' }, eth: { at: iso, close: '2410.1' } })

  it('keeps a historical map, and reads a missing bar as an explicit null', () => {
    const withBars = { ...snapshot(), lastClosed: bars() }
    expect(parseCrossAssetSnapshot(withBars)).toEqual(withBars)
    // 某个市场在窗口内没有收盘：给 null，不整块不给（否则另外两个资产的值会被一起丢掉）。
    const partial = { ...snapshot(), lastClosed: { ...bars(), index: null } }
    expect(parseCrossAssetSnapshot(partial)).toEqual(partial)
  })

  it('refuses a missing asset key, and refuses anything that is not a positive decimal price', () => {
    const { index, btc } = bars()
    expect(parseCrossAssetSnapshot({ ...snapshot(), lastClosed: { index, btc } })).toBeUndefined()
    expect(parseCrossAssetSnapshot({ ...snapshot(), lastClosed: { ...bars(), btc: { at: iso, close: '0' } } })).toBeUndefined()
    expect(parseCrossAssetSnapshot({ ...snapshot(), lastClosed: { ...bars(), eth: { at: iso, close: '2,410' } } })).toBeUndefined()
    // 收盘价不能晚于窗口结束：那是一根还没走完的 bar，把它当已收盘就是把进行中说成已定。
    expect(parseCrossAssetSnapshot({ ...snapshot(), lastClosed: { ...bars(), eth: { at: new Date(now + 300_000).toISOString(), close: '2410.1' } } })).toBeUndefined()
  })

  it('has not loosened the field set: live facts are still refused on a historical snapshot', () => {
    const live = { index: { state: 'missing' }, btc: { state: 'missing' }, eth: { state: 'missing' } }
    expect(parseCrossAssetSnapshot({ ...snapshot(), quotes: live })).toBeUndefined()
    expect(parseCrossAssetSnapshot({ ...snapshot(), lastClosed: bars(), quotes: live })).toBeUndefined()
  })

  it('still requires the map in current mode, where the row cannot be drawn without it', () => {
    const current = { ...snapshot(), mode: 'current', servedAt: new Date(now + 1000).toISOString(), asOf: new Date(now + 1000).toISOString(),
      indexSource: 'proxy', sourceState: 'live',
      quotes: { index: { state: 'missing' }, btc: { state: 'missing' }, eth: { state: 'missing' } },
      marketState: { index: 'open', btc: 'open', eth: 'open' },
      lastClosed: bars(), forming: { index: null, btc: null, eth: null } }
    ;(current.curves.index as { at: string; returnPercent: number | null }[]).forEach(point => { point.returnPercent = 0 })
    expect(parseCrossAssetSnapshot(current)).toEqual(current)
    const { lastClosed: _drop, ...withoutMap } = current
    expect(parseCrossAssetSnapshot(withoutMap)).toBeUndefined()
  })
})

describe('the relative-strength crossing on the wire (design 01 §3 row 5)', () => {
  /** 11:45 是 15 分钟拍桶的起点，且早于快照的 `asOf`（12:00）。 */
  const crossing = (overrides: Record<string, unknown> = {}) => ({
    a: 'btc',
    b: 'gold',
    reason: 'leader-change',
    previousAhead: 'gold',
    currentAhead: 'btc',
    observedAt: '2026-09-14T11:45:00.000Z',
    dedupeKey: 'btc-gold@2026-09-14T11:45:00.000Z',
    ...overrides
  })
  const withCrossings = (crossings: unknown) => ({ ...snapshot(), relativeStrengthCrossings: crossings })

  it('accepts the field, and keeps accepting a snapshot from a main process that has none', () => {
    // 可选的理由与 `reading` 同：老主进程不发送段，渲染层只是不画标记。
    expect(parseCrossAssetSnapshot(snapshot())).toBeDefined()
    expect(parseCrossAssetSnapshot(withCrossings([crossing()]))).toEqual(withCrossings([crossing()]))
    // 两种一对各至多一枚。
    expect(parseCrossAssetSnapshot(withCrossings([
      crossing(),
      crossing({
        a: 'btc', b: 'eth', reason: 'btc-eth',
        previousAhead: 'eth', currentAhead: 'btc',
        observedAt: '2026-09-14T11:30:00.000Z',
        dedupeKey: 'btc-eth@2026-09-14T11:30:00.000Z'
      })
    ]))).toBeDefined()
  })

  it('refuses more than two crossings, or two of one kind', () => {
    expect(parseCrossAssetSnapshot(withCrossings([crossing(), crossing(), crossing()]))).toBeUndefined()
    expect(parseCrossAssetSnapshot(withCrossings([crossing(), crossing({ observedAt: '2026-09-14T11:30:00.000Z', dedupeKey: 'btc-gold@2026-09-14T11:30:00.000Z' })]))).toBeUndefined()
  })

  it('refuses a leg outside the closed set, and a pair not in fixed order', () => {
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ a: 'dow' })]))).toBeUndefined()
    // `a` 必须按固定腿序在前：反了就无法从字段反推谁领先。
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ a: 'gold', b: 'btc', dedupeKey: 'gold-btc@2026-09-14T11:45:00.000Z' })]))).toBeUndefined()
  })

  it('refuses an ahead that is not one of the two legs, or did not change', () => {
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ currentAhead: 'eth' })]))).toBeUndefined()
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ previousAhead: 'btc' })]))).toBeUndefined()
  })

  it('refuses a crossing that is off the 5-minute grid, or lies in the future', () => {
    // 11:47 不在 5 分钟网格上：图上 x 与去重键都读它。
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ observedAt: '2026-09-14T11:47:00.000Z', dedupeKey: 'btc-gold@2026-09-14T11:47:00.000Z' })]))).toBeUndefined()
    // 11:05 是扫描的合法拍桶（扫描锚在 lastComplete，落桶本来就会落在 :05/:10），不许判非法。
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ observedAt: '2026-09-14T11:05:00.000Z', dedupeKey: 'btc-gold@2026-09-14T11:05:00.000Z' })]))).toBeDefined()
    // 未来拍：产生侧把窗口配错了。
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ observedAt: '2026-09-14T12:15:00.000Z', dedupeKey: 'btc-gold@2026-09-14T12:15:00.000Z' })]))).toBeUndefined()
  })

  it('derives the dedupe key instead of trusting the sender', () => {
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ dedupeKey: 'btc-gold@2026-09-14T11:30:00.000Z' })]))).toBeUndefined()
    expect(parseCrossAssetSnapshot(withCrossings([crossing({ extra: 1 })]))).toBeUndefined()
  })
})
