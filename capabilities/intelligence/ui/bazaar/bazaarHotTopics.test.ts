import { describe, expect, it } from 'vitest'

import {
  bazaarHotTopicKey,
  bazaarNextSelectionAfterHotRefresh,
  bazaarTopHotTopics,
  buildBazaarDeckItems,
  type BazaarHotTopic,
  type BazaarNewsItem
} from './bazaarModel'

function hot(rank: number, tag: string, url: string | null = `https://x/${rank}`): BazaarHotTopic {
  return {
    rank, tag, url, discussing: null, importance: null, eventKind: null,
    interpretation: null, coin: null, postWorthy: null, change: null
  }
}

const news = { id: 'n1' } as unknown as BazaarNewsItem

describe('热点追踪全量与选中稳定身份（2026-12-25）', () => {
  it('returns all topics sorted by real rank (no 5/10 cap); ties stable by url/tag', () => {
    const topics = [hot(10, 'ten'), hot(2, 'b', 'https://x/b'), hot(1, 'one'), hot(2, 'a', 'https://x/a'), ...Array.from({ length: 6 }, (_, i) => hot(i + 3, `t${i + 3}`))]
    const sorted = bazaarTopHotTopics(topics)
    expect(sorted).toHaveLength(10)
    expect(sorted.map((entry) => entry.rank)).toEqual([1, 2, 2, 3, 4, 5, 6, 7, 8, 10])
    expect(sorted.slice(1, 3).map((entry) => entry.tag)).toEqual(['a', 'b'])
    const deck = buildBazaarDeckItems([news], sorted)
    expect(deck.filter((item) => item.kind === 'hot')).toHaveLength(10)
  })

  it('selected hot: same topic rank change follows; removed/同 rank 换题 exits and falls back; loading/error keeps selection', () => {
    const selected: BazaarHotTopic = hot(2, 'topic-A', 'https://x/topic-A')
    const selection = { kind: 'hot' as const, rank: 2, hotKey: bazaarHotTopicKey(selected) }
    // 同话题 rank 2 → 3：跟随更新 rank。
    expect(bazaarNextSelectionAfterHotRefresh({
      selection, hotState: 'available',
      hotSorted: [hot(1, 'other'), hot(3, 'topic-A', 'https://x/topic-A')],
      newsState: 'available', newsSorted: [news]
    })).toEqual({ kind: 'hot', hotKey: bazaarHotTopicKey(selected), rank: 3 })
    // 同话题 rank 不变：不改选。
    expect(bazaarNextSelectionAfterHotRefresh({
      selection, hotState: 'available', hotSorted: [selected],
      newsState: 'available', newsSorted: [news]
    })).toBeUndefined()
    // 掉榜：回退到首条可用新闻。
    expect(bazaarNextSelectionAfterHotRefresh({
      selection, hotState: 'available', hotSorted: [hot(1, 'other')],
      newsState: 'available', newsSorted: [news]
    })).toEqual({ kind: 'news', id: 'n1' })
    // 同 rank 换成另一话题：身份不同，不继承旧选中，回退当前首条热点。
    expect(bazaarNextSelectionAfterHotRefresh({
      selection, hotState: 'available', hotSorted: [hot(2, 'topic-D'), hot(1, 'other')],
      newsState: 'empty', newsSorted: []
    })).toEqual({ kind: 'hot', hotKey: bazaarHotTopicKey(hot(2, 'topic-D')), rank: 2 })
    // 加载中/读失败不算淘汰、不清选中。
    for (const hotState of ['loading', 'unavailable', 'empty'] as const) {
      expect(bazaarNextSelectionAfterHotRefresh({
        selection, hotState, hotSorted: [],
        newsState: 'available', newsSorted: [news]
      })).toBeUndefined()
    }
  })

  it('selected hot re-appears in a later round as a new round: if it is back in current hotSorted it can be selected fresh', () => {
    // 选中被清空后，同一话题重新上榜以新身份/新 rank 重新可选（由当前 hotSorted 提供）。
    const back = hot(1, 'topic-A', 'https://x/topic-A')
    expect(bazaarNextSelectionAfterHotRefresh({
      selection: { kind: 'hot', rank: 2, hotKey: bazaarHotTopicKey(hot(2, 'topic-A', 'https://x/topic-A')) },
      hotState: 'available', hotSorted: [back],
      newsState: 'empty', newsSorted: []
    })).toEqual({ kind: 'hot', hotKey: bazaarHotTopicKey(back), rank: 1 })
  })
})
