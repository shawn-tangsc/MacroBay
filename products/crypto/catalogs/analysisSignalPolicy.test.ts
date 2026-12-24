import { describe, expect, it } from 'vitest'

import { decideSignalWake } from '@platform/ai/analysis-run/run/signalWakeCooldownPolicy'
import { signalGroupMergeKeyForProduct } from '@platform/desktop/main/analysisRunCapabilityWiring'
import { marketAnalysisSignalWiring } from './analysisSignalPolicy'

const OBSERVED = '2026-12-24T10:00:00.000Z'
const NOW = '2026-12-24T10:30:00.000Z'
const NEWS_TRIGGER = 'signal.news-sentiment.strong-story'

function newsGroupKey(dedupeKey: string): string {
  return signalGroupMergeKeyForProduct(marketAnalysisSignalWiring, 'news-sentiment', OBSERVED, dedupeKey)
}

describe('news-sentiment signal group anchors', () => {
  it('gives every item:<itemId> its own anchor instead of the shared UTC day group', () => {
    expect(newsGroupKey('item:item-a')).toBe('signal|news-sentiment|item:item-a')
    expect(newsGroupKey('item:item-b')).toBe('signal|news-sentiment|item:item-b')
    expect(newsGroupKey('item:item-a')).not.toBe(newsGroupKey('item:item-b'))
    // 同 item 重复请求仍落在同一组（去重键不变）。
    expect(newsGroupKey('item:item-a')).toBe(newsGroupKey('item:item-a'))
    // 任何新闻源（含 x-articles）无 storyKey 时都用同一个 item:<itemId> 键，天然生效。
    expect(newsGroupKey('item:x-article-item')).toBe('signal|news-sentiment|item:x-article-item')
  })

  it('queues two different items in the same UTC day without hitting market-state-cooldown', () => {
    const ledgerByGroup = new Map<string, Array<{ triggerKey: string; decision: string; createdAt: string }>>([
      [newsGroupKey('item:item-a'), [{
        triggerKey: NEWS_TRIGGER,
        decision: 'queued',
        createdAt: '2026-12-24T10:00:00.000Z'
      }]]
    ])
    const first = decideSignalWake({
      triggerKey: NEWS_TRIGGER,
      now: NOW,
      rows: ledgerByGroup.get(newsGroupKey('item:item-a'))!
    })
    expect(first).toMatchObject({ wake: false, reasonCode: 'market-state-cooldown' })
    const second = decideSignalWake({
      triggerKey: NEWS_TRIGGER,
      now: NOW,
      rows: ledgerByGroup.get(newsGroupKey('item:item-b')) ?? []
    })
    expect(second).toEqual({ wake: true })
  })

  it('keeps story: anchors, release anchors and non-news module day anchors unchanged', () => {
    expect(newsGroupKey('story:2026-12-24:eth-etf')).toBe('signal|news-sentiment|story:2026-12-24:eth-etf')
    expect(signalGroupMergeKeyForProduct(marketAnalysisSignalWiring, 'market-state', OBSERVED))
      .toBe('signal|market-state|2026-12-24')
    expect(signalGroupMergeKeyForProduct(marketAnalysisSignalWiring, 'macro-calendar', OBSERVED, undefined, 'release-1'))
      .toBe('signal|macro-calendar|release-1')
  })

  it('does not weaken the market-state signal cooldown on its own group', () => {
    const triggerKey = `${marketAnalysisSignalWiring.stateMachineWakeTriggerKeyPrefix}1`
    expect(signalGroupMergeKeyForProduct(marketAnalysisSignalWiring, 'market-state', OBSERVED))
      .toBe('signal|market-state|2026-12-24')
    expect(decideSignalWake({
      triggerKey,
      now: NOW,
      rows: [{ triggerKey, decision: 'queued', createdAt: OBSERVED }]
    })).toMatchObject({ wake: false, reasonCode: 'market-state-cooldown' })
  })
})
