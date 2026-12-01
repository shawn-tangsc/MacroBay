import { describe, expect, it } from 'vitest'

import { resolveNewsSentimentAutoAnalysis } from './newsSentimentAutoAnalysis'

const triggerKey = 'signal.news-sentiment.strong-story'
const storyKey = 'story:2026-11-27:item-rss:guid:1'
const skipped = (reasonCode: string | null, createdAt: string, key = triggerKey) => ({
  triggerKey: key, decision: 'skipped', reasonCode, createdAt
})

describe('resolveNewsSentimentAutoAnalysis', () => {
  it('says nothing when there is no merge key or no record at all', () => {
    // 没有归并键的新闻本来就不会成为候选；没有记录时我们**不知道**它为什么没跑，
    // 把「不知道」印成「未触发」就是把读不到写成事实。
    expect(resolveNewsSentimentAutoAnalysis({ ledger: [], runs: [] })).toBeUndefined()
    expect(resolveNewsSentimentAutoAnalysis({ storyKey: '   ', ledger: [], runs: [] })).toBeUndefined()
    expect(resolveNewsSentimentAutoAnalysis({ storyKey, ledger: [], runs: [] })).toBeUndefined()
  })

  it('reports the module gate reason of the newest skipped row', () => {
    expect(resolveNewsSentimentAutoAnalysis({
      storyKey,
      ledger: [skipped('sentiment-below-strength', '2026-11-27T10:00:00.000Z')],
      runs: []
    })).toEqual({ state: 'not-triggered', reasonCode: 'sentiment-below-strength' })
    // 同一件事被重新评分会再写一行：读者要看的是最近那一行给出的原因。
    expect(resolveNewsSentimentAutoAnalysis({
      storyKey,
      ledger: [
        skipped('sentiment-below-strength', '2026-11-27T10:00:00.000Z'),
        skipped('sentiment-stale', '2026-11-27T12:00:00.000Z')
      ],
      runs: []
    })).toEqual({ state: 'not-triggered', reasonCode: 'sentiment-stale' })
  })

  it('ignores ledger rows of other trigger keys', () => {
    // 同一组里可能混着市场线/日历线的行；不过滤就会把别人的原因安到新闻头上。
    expect(resolveNewsSentimentAutoAnalysis({
      storyKey,
      ledger: [skipped('market-hold', '2026-11-27T12:00:00.000Z', 'signal.open-interest.liquidation')],
      runs: []
    })).toBeUndefined()
  })

  it('a result beats an older rejection', () => {
    const ledger = [skipped('sentiment-below-strength', '2026-11-27T10:00:00.000Z')]
    expect(resolveNewsSentimentAutoAnalysis({ storyKey, ledger, runs: [{ status: 'succeeded' }] }))
      .toEqual({ state: 'published' })
    expect(resolveNewsSentimentAutoAnalysis({ storyKey, ledger, runs: [{ status: 'running' }] }))
      .toEqual({ state: 'pending' })
    expect(resolveNewsSentimentAutoAnalysis({ storyKey, ledger: [], runs: [{ status: 'failed' }] }))
      .toBeUndefined()
  })

  it('says nothing for a story that ran and did not succeed', () => {
    // 跑过但失败了：说「未触发」会把责任指错，说「在跑」会永远转圈；失败另有出处。
    expect(resolveNewsSentimentAutoAnalysis({
      storyKey,
      ledger: [{ triggerKey, decision: 'queued', reasonCode: null, createdAt: '2026-11-27T12:00:00.000Z' }],
      runs: [{ status: 'failed' }]
    })).toBeUndefined()
    // 即使更早还有一条被拒的历史行，跑过一次没成也不再拿旧原因给人看。
    expect(resolveNewsSentimentAutoAnalysis({
      storyKey,
      ledger: [skipped('sentiment-below-strength', '2026-11-27T10:00:00.000Z')],
      runs: [{ status: 'invalid-output' }]
    })).toBeUndefined()
  })

  it('a queued decision without a run yet is still pending', () => {
    expect(resolveNewsSentimentAutoAnalysis({
      storyKey,
      ledger: [{ triggerKey, decision: 'queued', reasonCode: null, createdAt: '2026-11-27T12:00:00.000Z' }],
      runs: []
    })).toEqual({ state: 'pending' })
  })

  it('a skipped row without a code still says not-triggered, without inventing a reason', () => {
    expect(resolveNewsSentimentAutoAnalysis({ storyKey, ledger: [skipped(null, '2026-11-27T12:00:00.000Z')], runs: [] }))
      .toEqual({ state: 'not-triggered' })
  })
})