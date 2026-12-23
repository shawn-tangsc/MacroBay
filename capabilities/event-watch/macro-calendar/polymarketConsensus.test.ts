import { describe, expect, it } from 'vitest'

import { parseBucketBounds, polymarketPeriodToken, polymarketSlugFor, readPolymarketConsensus } from '@capabilities/event-watch'

/**
 * 2026-11-14 真盘口（裁到用得到的那几个字段）。取数方式是**按 slug 直接查**
 * （`events?slug=`），所以只有一份载荷；线上把 `outcomePrices` 序列化成字符串，这里照抄。
 */
const detailPayload = JSON.stringify([{
  slug: 'core-pce-yoy-october-2026', volume: 33213.499325,
  markets: [
    { groupItemTitle: '3.1%', outcomePrices: '["0.0855", "0.9145"]' },
    { groupItemTitle: '3.2%', outcomePrices: '["0.595", "0.405"]' },
    { groupItemTitle: '3.3%', outcomePrices: '["0.23", "0.77"]' }
  ]
}])
/** 该期没开盘时 `?slug=` 回空数组。 */
const emptyPayload = JSON.stringify([])

const releaseAt = '2026-11-25T13:30:00.000Z'
const beforeRelease = '2026-11-14T00:00:00.000Z'

const fetchText = (payloads: readonly string[]) => {
  let index = 0
  return async () => payloads[Math.min(index++, payloads.length - 1)]!
}

describe('readPolymarketConsensus', () => {
  it('reverse-engineers 3.2% and carries the volume and observation time', async () => {
    const reading = await readPolymarketConsensus({
      metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-10', releaseAt, asOf: beforeRelease,
      fetchText: fetchText([detailPayload])
    })
    expect(reading).toEqual({
      state: 'ok', value: 3.2, marketVolume: 33213.499325, asOf: beforeRelease, provenance: 'market-implied',
      // 地址是这一场的站内页：slug 已经在 `?slug=` 那一步精确核对过，不是按名字拼的。
      marketUrl: 'https://polymarket.com/event/core-pce-yoy-october-2026',
      // 原始桶原样保留（不折叠、不归一）：yes 概率就是源给的数，合计不等于 1 也照抄。
      buckets: [
        { label: '3.1%', yes: 0.0855, lower: 3.1, upper: 3.1 },
        { label: '3.2%', yes: 0.595, lower: 3.2, upper: 3.2 },
        { label: '3.3%', yes: 0.23, lower: 3.3, upper: 3.3 }
      ]
    })
  })

  /** 非农的档位是绝对人数（`100k to 125k`），卡片口径是千：换算只做一次，读出 87.5 而不是 87500。 */
  it('converts the jobs distribution from absolute counts to thousands', async () => {
    const payload = JSON.stringify([{ slug: 'how-many-jobs-added-in-november-2026', volume: 5285, markets: [
      { groupItemTitle: '75k to 100k', outcomePrices: '["0.5", "0.5"]' },
      { groupItemTitle: '100k to 125k', outcomePrices: '["0.5", "0.5"]' }
    ] }])
    const reading = await readPolymarketConsensus({
      metricKey: 'US.NONFARM.SA.CHANGE', period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z', asOf: beforeRelease,
      fetchText: async () => payload
    })
    expect(reading).toMatchObject({ state: 'ok', marketVolume: 5285 })
    expect(reading.state === 'ok' ? reading.value : NaN).toBeCloseTo(87.5, 5)
  })

  /** 判红一：有盘却显示「暂无」——期间对不上时也不许拿别的期次凑。 */
  it('does not borrow another period when the exact period has no market', async () => {
    const reading = await readPolymarketConsensus({
      metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-11', releaseAt, asOf: beforeRelease,
      fetchText: fetchText([emptyPayload])
    })
    expect(reading).toEqual({ state: 'unavailable', reason: 'no-market' })
  })

  /**
   * 判红三：模板算出了 slug，但查回来的是**另一场**（期间不同）——这一期就没盘。
   *
   * 这是「不许按名字拼地址」的直接判红：只要 slug 没有精确相等，读数里连 `marketUrl` 这个键
   * 都不许出现，否则卡上会出现一个打开别人那一期的死链。
   */
  it('reports no market when the slug comes back as a different event, and carries no address', async () => {
    const otherPeriod = JSON.stringify([{
      slug: 'core-pce-yoy-november-2026', volume: 33213.499325,
      markets: [{ groupItemTitle: '3.2%', outcomePrices: '["0.595", "0.405"]' }]
    }])
    const reading = await readPolymarketConsensus({
      metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-10', releaseAt, asOf: beforeRelease,
      fetchText: fetchText([otherPeriod])
    })
    expect(reading).toEqual({ state: 'unavailable', reason: 'no-market' })
    expect(reading).not.toHaveProperty('marketUrl')
  })

  /** 判红二：发布之后不取盘（那时价格是结果，不是预期）。 */
  it('refuses a market read taken at or after the release', async () => {
    const reading = await readPolymarketConsensus({
      metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-10', releaseAt, asOf: '2026-11-26T00:00:00.000Z',
      fetchText: fetchText([detailPayload])
    })
    expect(reading).toEqual({ state: 'unavailable', reason: 'after-release' })
  })

  it('says unavailable when the fetch fails, instead of inventing a number', async () => {
    const reading = await readPolymarketConsensus({
      metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-10', releaseAt, asOf: beforeRelease,
      fetchText: async () => { throw new Error('network') }
    })
    expect(reading).toEqual({ state: 'unavailable', reason: 'read-failed' })
  })
})

describe('盘口按**概念**建表（M4）：变体换码不用改这张表', () => {
  /**
   * 用户 2026-11-14 报「三张卡又全空了」的真因：PCE 卡换成了季调码，而 slug 模板表还写着未季调码——
   * `polymarketSlugFor` 返回 undefined，直接判成 `no-market`，卡上写「盘未开」，可市场一直开着。
   * 这条用例钉住：**卡片真正读的那个码**必须拼得出 slug。
   */
  it('builds the core-PCE slug from the code the card actually reads', () => {
    expect(polymarketSlugFor('US.CORE_PCE.SA.YOY', '2026-10')).toBe('core-pce-yoy-october-2026')
  })

  /** 行为判据（M4）：同一概念的季调与未季调变体取到**同一个市场**，换码不再需要搬表。 */
  it('resolves both variants of one concept to the same market', () => {
    expect(polymarketSlugFor('US.CORE_PCE.NSA.YOY', '2026-10'))
      .toBe(polymarketSlugFor('US.CORE_PCE.SA.YOY', '2026-10'))
    expect(polymarketSlugFor('US.CPI.NSA.YOY', '2026-11')).toBe('november-inflation-us-annual')
  })

  it('returns undefined for a concept with no template instead of guessing a slug', () => {
    // 瞎猜一个 slug 会去查一个不存在的盘，而那个查询看起来完全正常。
    expect(polymarketSlugFor('US.PCE.SA.MOM', '2026-10')).toBeUndefined()
  })
})

describe('parseBucketBounds', () => {
  it.each([
    ['≤3.2%', { upper: 3.2 }],
    ['≥4.3%', { lower: 4.3 }],
    ['3.7%', { lower: 3.7, upper: 3.7 }],
    ['<25k', { upper: 25000 }],
    ['150k+', { lower: 150000 }],
    ['100k to 125k', { lower: 100000, upper: 125000 }]
  ])('reads %s', (label, expected) => {
    expect(parseBucketBounds(label)).toEqual(expected)
  })

  it('returns undefined for a label with no number, instead of guessing', () => {
    expect(parseBucketBounds('other')).toBeUndefined()
  })
})

describe('polymarketPeriodToken', () => {
  it('turns a period into the month name the venue uses', () => {
    expect(polymarketPeriodToken('2026-10')).toBe('October 2026')
    expect(polymarketPeriodToken('2026-13')).toBeUndefined()
  })
})
