import { describe, expect, it } from 'vitest'

import type { NewsSentimentEntity } from '../schema/newsSentiment'
import { itemIdOfStoryKey, sharesStoryEvent, storyKeyOf, utcDayBucket } from './newsSentimentStoryKey'

const org = (name: string): NewsSentimentEntity => ({ name, kind: 'org' })
const event = (name: string): NewsSentimentEntity => ({ name, kind: 'event' })
const asset = (name: string): NewsSentimentEntity => ({ name, kind: 'asset' })
const person = (name: string): NewsSentimentEntity => ({ name, kind: 'person' })

/** 11-04 那类真实形状：同一件事被写在不同标题里，共享事件词与机构词。 */
const electionDay = [
  { itemId: 'item-a', publishedAt: '2026-11-04T04:55:00.000Z', entities: [event('us midterm elections'), org('democrats'), asset('bitcoin')] },
  { itemId: 'item-b', publishedAt: '2026-11-04T05:38:00.000Z', entities: [event('us midterm elections'), org('democrats'), asset('bitcoin')] },
  { itemId: 'item-c', publishedAt: '2026-11-04T06:14:00.000Z', entities: [event('us midterm elections'), org('democrats'), asset('bitcoin')] }
]

describe('storyKeyOf', () => {
  it('anchors the key on the first report that got one, and later reports adopt it', () => {
    // 一轮评分按最新优先：较晚发布的那条先被评出来、先拿到键；较早那条随后并入它，
    // 而不是另起一个键——否则同一件事会有两个键。
    const firstScored = storyKeyOf({
      itemId: 'item-c',
      publishedAt: '2026-11-04T06:14:00.000Z',
      entities: electionDay[2]!.entities,
      peers: electionDay.slice(0, 2)
    })
    expect(firstScored).toBe('story:2026-11-04:item-c')

    const laterScored = storyKeyOf({
      itemId: 'item-a',
      publishedAt: '2026-11-04T04:55:00.000Z',
      entities: electionDay[0]!.entities,
      peers: [{ ...electionDay[1]!, storyKey: 'story:2026-11-04:item-c' }]
    })
    expect(laterScored).toBe('story:2026-11-04:item-c')
  })

  it('is order independent: shuffling the peers cannot change the key', () => {
    const peers = electionDay.slice(0, 2).map((peer) => ({ ...peer, storyKey: 'story:2026-11-04:item-a' }))
    const key = storyKeyOf({
      itemId: 'item-c',
      publishedAt: '2026-11-04T06:14:00.000Z',
      entities: electionDay[2]!.entities,
      peers: [peers[1]!, peers[0]!]
    })
    expect(key).toBe('story:2026-11-04:item-a')
  })

  it('is idempotent: the same input twice yields the same key', () => {
    const input = {
      itemId: 'item-b',
      publishedAt: '2026-11-04T05:38:00.000Z',
      entities: electionDay[1]!.entities,
      peers: electionDay
    }
    expect(storyKeyOf(input)).toBe(storyKeyOf(input))
  })

  it('does not merge two stories that only share coins', () => {
    const left = storyKeyOf({
      itemId: 'item-market',
      publishedAt: '2026-11-04T09:00:00.000Z',
      entities: [asset('bitcoin'), asset('ethereum')]
    })
    const right = storyKeyOf({
      itemId: 'item-other',
      publishedAt: '2026-11-04T09:05:00.000Z',
      entities: [asset('bitcoin'), asset('ethereum')],
      peers: [{ itemId: 'item-market', publishedAt: '2026-11-04T09:00:00.000Z', entities: [asset('bitcoin'), asset('ethereum')] }]
    })
    expect(left).toBe('story:2026-11-04:item-market')
    expect(right).toBe('story:2026-11-04:item-other')
    expect(sharesStoryEvent([asset('bitcoin'), asset('ethereum')], [asset('bitcoin'), asset('ethereum')])).toBe(false)
  })

  it('keeps two different exchange incidents apart even though both are "a hack"', () => {
    const mercado = [org('mercado bitcoin'), event('hack'), asset('bitcoin')]
    const binance = [org('binance'), event('hack'), asset('bitcoin')]
    const key = storyKeyOf({
      itemId: 'item-binance',
      publishedAt: '2026-11-03T06:00:00.000Z',
      entities: binance,
      peers: [{ itemId: 'item-mercado', publishedAt: '2026-11-03T05:00:00.000Z', entities: mercado }]
    })
    expect(key).toBe('story:2026-11-03:item-binance')
    expect(sharesStoryEvent(mercado, binance)).toBe(false)
  })

  it('returns no key when there are no entities, or when the date cannot be read', () => {
    expect(
      storyKeyOf({ itemId: 'item-a', publishedAt: '2026-11-04T04:55:00.000Z', entities: [] })
    ).toBeUndefined()
    expect(
      storyKeyOf({ itemId: 'item-a', publishedAt: 'not-a-date', entities: [org('binance'), event('hack')] })
    ).toBeUndefined()
  })

  it('merges two reports of one event on the same day, and never across the day bucket', () => {
    // 两条都在同一天、相隔 1 小时 40 分（在 2 小时邻近窗内）→ 并。
    const entitySet = [org('binance'), event('hack')]
    expect(
      storyKeyOf({
        itemId: 'item-late',
        publishedAt: '2026-11-03T01:50:00.000Z',
        entities: entitySet,
        peers: [
          { itemId: 'item-early', publishedAt: '2026-11-03T00:10:00.000Z', entities: entitySet, storyKey: 'story:2026-11-03:item-early' }
        ]
      })
    ).toBe('story:2026-11-03:item-early')
    // 只隔 20 分钟但跨了 UTC 日 → 仍是两条：日桶在成簇之前就把成员筛掉了（宁可漏并，不可误并）。
    expect(
      storyKeyOf({
        itemId: 'item-next-day',
        publishedAt: '2026-11-04T00:10:00.000Z',
        entities: entitySet,
        peers: [{ itemId: 'item-late', publishedAt: '2026-11-03T23:50:00.000Z', entities: entitySet }]
      })
    ).toBe('story:2026-11-04:item-next-day')
  })

  it('keeps three different events apart even though one company and one person appear in all of them', () => {
    // 真实事故（用户 2026-12-02 看到的「一条解读讲了一整天」）：同一归并键并了 22 条，
    // 前三条分别是盘面综述 / 黄仁勋听证 / 彭博间谍风波——只因共享 nvidia 与 jensen huang 就被并成一件。
    // 实体集与时间照真库抄，来源同为 Binance Square news；相隔都在 2 小时内，所以只靠邻近拆不开，
    // 拆开它们的必须是「同一件事先要『什么事』对得上」这条判据。
    const brief = [
      asset('bitcoin'), org('federal reserve'), org('nvidia'), org('senate banking committee'),
      org('strategy'), person('donald trump'), person('jensen huang')
    ]
    const hearing = [
      event('jensen huang hearing'), org('china'), org('nvidia'), org('rhodium group'),
      org('united states'), person('jensen huang'), person('reva goujon')
    ]
    const spyScandal = [event('spying scandal'), org('bloomberg'), org('congress'), org('nvidia'), person('jensen huang')]

    const source = 'binance-square-news'
    const briefKey = storyKeyOf({ itemId: 'item-brief', publishedAt: '2026-12-02T00:02:35.000Z', entities: brief, sourceId: source })
    const hearingKey = storyKeyOf({
      itemId: 'item-hearing', publishedAt: '2026-12-02T00:44:13.000Z', entities: hearing, sourceId: source,
      peers: [{ itemId: 'item-brief', publishedAt: '2026-12-02T00:02:35.000Z', entities: brief, sourceId: source, storyKey: briefKey! }]
    })
    const spyKey = storyKeyOf({
      itemId: 'item-spy', publishedAt: '2026-12-02T00:52:05.000Z', entities: spyScandal, sourceId: source,
      peers: [
        { itemId: 'item-brief', publishedAt: '2026-12-02T00:02:35.000Z', entities: brief, sourceId: source, storyKey: briefKey! },
        { itemId: 'item-hearing', publishedAt: '2026-12-02T00:44:13.000Z', entities: hearing, sourceId: source, storyKey: hearingKey! }
      ]
    })

    expect(briefKey).toBe('story:2026-12-02:item-brief')
    expect(hearingKey).toBe('story:2026-12-02:item-hearing')
    expect(spyKey).toBe('story:2026-12-02:item-spy')
    // 逐对也要否掉：共享 nvidia + jensen huang 不足以成边。
    expect(sharesStoryEvent(brief, hearing)).toBe(false)
    expect(sharesStoryEvent(hearing, spyScandal)).toBe(false)
  })

  it('starts a new story when the next report is more than two hours after the anchor', () => {
    // 架构师 2026-12-02 §2 ②：与簇锚点比、超过 2 小时就另起；不做链式传递，否则一整天串成一条。
    const entitySet = [org('binance'), event('hack')]
    const anchorItem = { itemId: 'item-anchor', publishedAt: '2026-11-03T00:00:00.000Z', entities: entitySet, storyKey: 'story:2026-11-03:item-anchor' }
    expect(storyKeyOf({
      itemId: 'item-inside', publishedAt: '2026-11-03T01:59:00.000Z', entities: entitySet, peers: [anchorItem]
    })).toBe('story:2026-11-03:item-anchor')
    // 跨过 2 小时：即使建边条件全满足，也另起一条。
    expect(storyKeyOf({
      itemId: 'item-outside', publishedAt: '2026-11-03T02:01:00.000Z', entities: entitySet, peers: [anchorItem]
    })).toBe('story:2026-11-03:item-outside')
  })

  it('rejects a peer with the same itemId so a re-score cannot become its own peer', () => {
    const entities = [org('binance'), event('hack')]
    expect(
      storyKeyOf({
        itemId: 'item-a',
        publishedAt: '2026-11-03T05:00:00.000Z',
        entities,
        peers: [{ itemId: 'item-a', publishedAt: '2026-11-03T05:00:00.000Z', entities }]
      })
    ).toBe('story:2026-11-03:item-a')
  })
})

describe('utcDayBucket', () => {
  it('reads the UTC date, not the local one', () => {
    expect(utcDayBucket('2026-11-03T23:50:00.000Z')).toBe('2026-11-03')
    expect(utcDayBucket('2026-11-04T00:10:00.000Z')).toBe('2026-11-04')
    expect(utcDayBucket('2026-11-04T00:10:00.000+08:00')).toBe('2026-11-03')
    expect(utcDayBucket('not-a-date')).toBeUndefined()
  })
})

describe('itemIdOfStoryKey', () => {
  it('reads the anchored item back, including ids that carry colons', () => {
    // 条目 id 自己带冒号（`item-rss:guid:…`）：只切桶后那一个分隔符，其余整段都是条目 id。
    expect(itemIdOfStoryKey('story:2026-11-30:item-rss:guid:news-1')).toBe('item-rss:guid:news-1')
    expect(itemIdOfStoryKey('story:2026-11-30:plain-item')).toBe('plain-item')
  })

  it('answers undefined for a key that is not a story key, so the caller can say "no anchor"', () => {
    expect(itemIdOfStoryKey('manual.refresh')).toBeUndefined()
    expect(itemIdOfStoryKey('story:2026-11-30:')).toBeUndefined()
    expect(itemIdOfStoryKey('story::item')).toBeUndefined()
  })
})
