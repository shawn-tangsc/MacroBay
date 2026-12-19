import { describe, expect, it } from 'vitest'

import { newsSentimentTriggerFactVerdict } from './newsSentimentTriggerFactValidation'

/**
 * 舆情档的触发新闻判据（R44）：只读结构化引用。
 *
 * 判据的三条边界都钉在这里：引用了那条新闻 → 通过；只引别的（行情/别的新闻）→ 点名拒；
 * 锚点缺席与「快照里没有这条新闻」→ 具名不适用，不静默、也不当成模型写错。
 */
const anchorItem = 'item-rss:guid:news-1'

function output(citations: readonly string[]) {
  return {
    transmissionHypotheses: citations.length === 0 ? [] : [{ evidenceRefIds: [...citations] }],
    marketReaction: [],
    supportingEvidence: [],
    counterEvidence: [],
    directions: [],
    nextCatalysts: []
  }
}

const facts = [{ evidenceRefId: anchorItem }, { evidenceRefId: 'item-rss:guid:news-2' }, { evidenceRefId: 'mi-ev-market' }]
const newsTrigger = (newsAnchor?: Readonly<{ state: 'anchor'; itemId: string } | { state: 'absent'; reasonCode: string }>) =>
  ({ moduleId: 'news-sentiment' as const, triggerKey: 'signal.news-sentiment.strong-story', ...(newsAnchor === undefined ? {} : { newsAnchor }) })

describe('news sentiment trigger fact verdict', () => {
  it('passes when the answer cites the triggering story', () => {
    expect(newsSentimentTriggerFactVerdict(output([anchorItem]), facts, newsTrigger({ state: 'anchor', itemId: anchorItem })))
      .toEqual({ kind: 'cited' })
  })

  it('refuses an answer that cites other readings but not the triggering story', () => {
    // 只引行情读数与另一条新闻：舆情门槛那条（至少引一条舆情事实）会放过，这一条必须拦。
    expect(newsSentimentTriggerFactVerdict(output(['mi-ev-market', 'item-rss:guid:news-2']), facts, newsTrigger({ state: 'anchor', itemId: anchorItem })))
      .toEqual({ kind: 'missing', itemId: anchorItem })
  })

  it('says "not applicable" with the ledger-given reason when the anchor is absent', () => {
    expect(newsSentimentTriggerFactVerdict(output([anchorItem]), facts, newsTrigger({ state: 'absent', reasonCode: 'trigger-ledger-without-story-anchor' })))
      .toEqual({ kind: 'not-applicable', note: { rule: 'analysis-sentiment-without-news-fact', reasonCode: 'trigger-ledger-without-story-anchor' } })
  })

  it('does not judge a story the snapshot never carried', () => {
    expect(newsSentimentTriggerFactVerdict(output([]), [{ evidenceRefId: 'mi-ev-market' }], newsTrigger({ state: 'anchor', itemId: anchorItem })))
      .toEqual({ kind: 'not-applicable', note: { rule: 'analysis-sentiment-without-news-fact', reasonCode: 'news-sentiment-anchor-fact-absent' } })
  })

  it('leaves other lines alone', () => {
    expect(newsSentimentTriggerFactVerdict(output([]), facts, { moduleId: 'capital', triggerKey: 'signal.capital.stablecoin-flow' }))
      .toEqual({ kind: 'cited' })
  })
})
