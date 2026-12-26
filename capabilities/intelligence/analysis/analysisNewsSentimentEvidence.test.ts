import { describe, expect, it } from 'vitest'
import type { MarketAnalysisContextAvailable } from '@capabilities/briefing/browser'
import { appendAnalysisEventEvidence } from './analysisEventEvidence'
import { appendAnalysisNewsSentiment, newsSentimentSince, resolveNewsSentimentWindow } from './analysisNewsSentimentEvidence'

const asOf = '2026-10-29T12:00:00.000Z'

function context(overrides: Partial<MarketAnalysisContextAvailable> = {}): MarketAnalysisContextAvailable {
  return {
    state: 'available', schemaVersion: 2, profileId: 'crypto-market-analysis-v1', eventGroupId: 'mi-eg-1',
    asOf, dataCutoff: asOf, snapshotId: null, snapshotHash: null, facts: [], missingDomains: [], caveats: [],
    evidenceRefs: [], sourceHealth: [], domainAccess: [], ...overrides
  } as MarketAnalysisContextAvailable
}

type Item = Readonly<{
  itemId: string; title: string; displayTitle?: string; sourceId: string; sourceName: string
  publishedAt: string; scoredAt: string; polarity: 'bullish' | 'bearish' | 'neutral' | 'mixed'
  strength: number; confidence: number; symbols: readonly string[]
}>

function item(overrides: Partial<Item> = {}): Item {
  const publishedAt = overrides.publishedAt ?? '2026-10-29T11:20:00.000Z'
  return {
    itemId: 'item-bull', title: 'Spot ETF inflows accelerate', displayTitle: '现货 ETF 净流入加速',
    sourceId: 'coindesk-rss', sourceName: 'CoinDesk RSS', publishedAt,
    // Scored five minutes after publication unless the case says otherwise.
    scoredAt: overrides.scoredAt ?? new Date(Date.parse(publishedAt) + 5 * 60_000).toISOString(),
    polarity: 'bullish', strength: 4, confidence: 82, symbols: ['BTC'], ...overrides
  }
}

function evidence(itemId: string, publishedAt: string) {
  const ref = { evidenceRefId: `ev-${itemId}`, itemId, sourceId: 'coindesk-rss', visibleAt: publishedAt, publishedAt, detectedAt: publishedAt, excerptHash: 'a'.repeat(64) }
  return { evidenceRefs: [ref], data: { evidenceRef: ref, title: 'title', excerpt: 'excerpt' } }
}

const reader = (items: readonly Item[]) => ({
  query: async () => ({ state: 'available' as const, asOf, generatedAt: asOf, window: '1h' as const, items, caveats: [] })
})

describe('analysisNewsSentiment', () => {
  it('uses the previous daily 08:00 open as the occurrence floor and the last run as the visibility floor', () => {
    // asOf = 20:00 Asia/Shanghai (12:00Z); the previous daily 08:00 open strictly before it is 08:00 local same day (00:00Z).
    const previousOpen = Date.parse('2026-10-29T00:00:00.000Z')
    expect(resolveNewsSentimentWindow(asOf, '2026-10-29T11:30:00.000Z', 'Asia/Shanghai')).toMatchObject({
      windowStartMs: previousOpen, scoredSinceMs: Date.parse('2026-10-29T11:30:00.000Z'), window: '24h'
    })
    // Older than that open: the occurrence floor wins over the stale run.
    expect(resolveNewsSentimentWindow(asOf, '2026-10-28T23:00:00.000Z', 'Asia/Shanghai')).toMatchObject({ windowStartMs: previousOpen, scoredSinceMs: previousOpen })
    // No previous analysis at all, and a run from days ago, both land on the same floor.
    expect(resolveNewsSentimentWindow(asOf, undefined, 'Asia/Shanghai')).toMatchObject({ windowStartMs: previousOpen, scoredSinceMs: previousOpen })
    expect(resolveNewsSentimentWindow(asOf, '2026-09-01T00:00:00.000Z', 'Asia/Shanghai')).toMatchObject({ windowStartMs: previousOpen, scoredSinceMs: previousOpen })
  })

  it('sets the 08:00 run window floor to the previous day 08:00 in the reader time zone', () => {
    // asOf = 08:00 Asia/Shanghai exactly on 2026-10-29 (00:00Z): the daily open itself is not strictly before asOf,
    // so the floor is the previous day's 08:00 local (2026-10-28 08:00 +08:00 = 2026-10-28T00:00:00Z).
    expect(resolveNewsSentimentWindow('2026-10-29T00:00:00.000Z', undefined, 'Asia/Shanghai')).toMatchObject({
      windowStartMs: Date.parse('2026-10-28T00:00:00.000Z'),
      scoredSinceMs: Date.parse('2026-10-28T00:00:00.000Z')
    })
    // A run at 07:59 local the same day also looks back to the previous day's 08:00, not to 08:00 today.
    expect(resolveNewsSentimentWindow('2026-10-28T23:59:00.000Z', undefined, 'Asia/Shanghai').windowStartMs)
      .toBe(Date.parse('2026-10-28T00:00:00.000Z'))
    // New York DST day: 2026-11-01 01:00Z before the fall-back is still 2026-10-31 21:00 EDT; floor = 2026-10-31 08:00 local.
    // On 2026-10-31 the zone is still EDT (UTC-4): 08:00 local = 12:00Z on 2026-10-31.
    expect(resolveNewsSentimentWindow('2026-11-01T01:00:00.000Z', undefined, 'America/New_York').windowStartMs)
      .toBe(Date.parse('2026-10-31T12:00:00.000Z'))
  })

  it('adds only non-neutral items published after the previous analysis, as citable facts', async () => {
    const items = [
      item({ itemId: 'item-bull', polarity: 'bullish' }),
      item({ itemId: 'item-bear', polarity: 'bearish', publishedAt: '2026-10-29T11:40:00.000Z', title: 'Exchange outage', displayTitle: '交易所故障' }),
      item({ itemId: 'item-neutral', polarity: 'neutral', publishedAt: '2026-10-29T11:50:00.000Z' }),
      item({ itemId: 'item-old', polarity: 'bullish', publishedAt: '2026-10-29T10:00:00.000Z' })
    ]
    const getEvidenceExcerpt = async (input: { itemId: string }) => {
      const found = items.find(entry => entry.itemId === input.itemId)!
      return evidence(found.itemId, found.publishedAt)
    }

    const updated = await appendAnalysisNewsSentiment(context(), { getEvidenceExcerpt } as never, reader(items) as never, {
      asOf, timeZone: 'UTC', since: '2026-10-29T11:00:00.000Z'
    })

    expect(updated.facts.map(fact => fact.factId)).toHaveLength(2)
    const [first] = updated.facts
    expect(first).toMatchObject({
      domain: 'sentiment', metric: 'news-sentiment', subject: 'BTC', comparability: 'not-comparable', evidenceRefId: 'ev-item-bear'
    })
    expect(String(first!.value)).toContain('bearish')
    expect(String(first!.value)).toContain('交易所故障')
    expect(updated.evidenceRefs.map(ref => ref.evidenceRefId).sort()).toEqual(['ev-item-bear', 'ev-item-bull'])
    // The neutral item and the one from before the last analysis are not in the run.
    expect(JSON.stringify(updated.facts)).not.toContain('item-neutral')
    expect(JSON.stringify(updated.facts)).not.toContain('item-old')
  })

  it('keeps the anchor excerpt as it is when the same item is also the top news', async () => {
    const getEvidenceExcerpt = async (input: { itemId: string }) => evidence(input.itemId, '2026-10-29T11:20:00.000Z')
    // The anchor evidence is added first, exactly as the freeze path does; the same item then
    // appearing in the sentiment list must not be relabelled a second time.
    const anchorContext = await appendAnalysisEventEvidence(
      context(), { eventRefs: ['item-bull'], groupType: 'sentiment' }, { getEvidenceExcerpt } as never
    )
    const updated = await appendAnalysisNewsSentiment(anchorContext, { getEvidenceExcerpt } as never,
      reader([item()]) as never, { asOf, timeZone: 'UTC', since: '2026-10-29T11:00:00.000Z' })

    expect(updated.facts.filter(fact => fact.metric === 'news-sentiment')).toHaveLength(0)
    expect(updated.facts[0]).toMatchObject({ metric: 'event-excerpt', evidenceRefId: 'ev-item-bull' })
  })

  it('picks up a headline scored after the previous run though it was published before it', async () => {
    // The previous run could not see it (its score landed after that snapshot's cutoff). Filtering
    // by publication against the run start would lose it for good; filtering by score recovers it.
    const lagged = item({ itemId: 'item-lag', publishedAt: '2026-10-29T10:55:00.000Z', scoredAt: '2026-10-29T11:05:00.000Z' })
    const alreadyAnalysed = item({ itemId: 'item-done', publishedAt: '2026-10-29T10:30:00.000Z', scoredAt: '2026-10-29T10:35:00.000Z' })
    const olderThanTheOpen = item({ itemId: 'item-older', publishedAt: '2026-10-29T07:00:00.000Z', scoredAt: '2026-10-29T11:30:00.000Z' })
    const items = [lagged, alreadyAnalysed, olderThanTheOpen]
    const getEvidenceExcerpt = async (input: { itemId: string }) => {
      const found = items.find(entry => entry.itemId === input.itemId)!
      return evidence(found.itemId, found.publishedAt)
    }

    const updated = await appendAnalysisNewsSentiment(context(), { getEvidenceExcerpt } as never, reader(items) as never, {
      asOf, timeZone: 'UTC', since: '2026-10-29T11:00:00.000Z'
    })

    expect(updated.facts).toHaveLength(1)
    expect(String(updated.facts[0]!.value)).toContain('现货 ETF 净流入加速')
    // Published before the previous open: the occurrence floor still excludes it.
    expect(JSON.stringify(updated.facts)).not.toContain('item-older')
  })

  it('keeps a mixed item because it still carries a direction', async () => {
    const mixed = item({ itemId: 'item-mixed', polarity: 'mixed', title: 'Flows conflict' })
    const getEvidenceExcerpt = async (input: { itemId: string }) => evidence(input.itemId, mixed.publishedAt)
    const updated = await appendAnalysisNewsSentiment(context(), { getEvidenceExcerpt } as never, reader([mixed]) as never, {
      asOf, timeZone: 'UTC', since: '2026-10-29T11:00:00.000Z'
    })
    expect(updated.facts).toHaveLength(1)
    expect(String(updated.facts[0]!.value)).toContain('mixed')
  })

  it('names an unavailable store instead of pretending there was no news', async () => {
    const unavailable = { query: async () => ({ state: 'unavailable' as const, asOf, generatedAt: asOf, window: '1h' as const, items: [], caveats: [] }) }
    const updated = await appendAnalysisNewsSentiment(context(), { getEvidenceExcerpt: async () => undefined } as never, unavailable as never, { asOf, timeZone: 'UTC' })
    expect(updated.caveats).toContain('news-sentiment-unavailable')
    expect(updated.facts).toHaveLength(0)

    // No reader wired at all is the same gap, not an empty window.
    const missing = await appendAnalysisNewsSentiment(context(), { getEvidenceExcerpt: async () => undefined } as never, undefined, { asOf, timeZone: 'UTC' })
    expect(missing.caveats).toContain('news-sentiment-unavailable')
  })

  it('says the window had no new strong stories, which is not the same as an unreadable store', async () => {
    // 2026-12-07 真机：库读得到、只是这一窗口没有新的强故事，旧版静默——读者分不清「市场安静」
    // 与「我们的库坏了」。两句必须分开：这句是「确实没有」，`news-sentiment-unavailable` 是「没拿到」。
    const updated = await appendAnalysisNewsSentiment(context(), { getEvidenceExcerpt: async () => undefined } as never,
      reader([item({ polarity: 'neutral' })]) as never, { asOf, timeZone: 'UTC', since: '2026-10-29T11:00:00.000Z' })
    expect(updated.caveats).toContain('news-sentiment-none-in-window')
    expect(updated.caveats).not.toContain('news-sentiment-unavailable')
    expect(updated.facts).toHaveLength(0)
  })

  it('adds nothing when the window has only neutral items', async () => {
    const getEvidenceExcerpt = async (input: { itemId: string }) => evidence(input.itemId, '2026-10-29T11:20:00.000Z')
    const updated = await appendAnalysisNewsSentiment(context(), { getEvidenceExcerpt } as never,
      reader([item({ polarity: 'neutral' })]) as never, { asOf, timeZone: 'UTC', since: '2026-10-29T11:00:00.000Z' })
    expect(updated.facts).toHaveLength(0)
    expect(updated.caveats).not.toContain('news-sentiment-unavailable')
  })
  it('continues from the latest published run and ignores failed or running ones', () => {
    expect(newsSentimentSince([
      { status: 'succeeded', startedAt: '2026-10-29T19:48:00.000Z', queuedAt: '2026-10-29T19:47:00.000Z', completedAt: '2026-10-29T19:50:00.000Z' },
      { status: 'running', startedAt: '2026-10-29T21:00:00.000Z', queuedAt: '2026-10-29T20:59:00.000Z', completedAt: null },
      { status: 'failed', startedAt: '2026-10-29T20:10:00.000Z', queuedAt: '2026-10-29T20:09:00.000Z', completedAt: '2026-10-29T20:11:00.000Z' }
    ])).toBe('2026-10-29T19:47:00.000Z')
    // Nothing published yet: the group's previous snapshot is the boundary.
    expect(newsSentimentSince([], '2026-10-29T00:00:00.000Z')).toBe('2026-10-29T00:00:00.000Z')
    expect(newsSentimentSince([])).toBeUndefined()
  })

  it('drops an item revised after the cutoff, like the anchor path does', async () => {
    const getEvidenceExcerpt = async (input: { itemId: string }) => evidence(input.itemId, '2026-10-29T11:20:00.000Z')
    const updated = await appendAnalysisNewsSentiment(context(), { getEvidenceExcerpt } as never, reader([item()]) as never,
      { asOf, timeZone: 'UTC', since: '2026-10-29T11:00:00.000Z' },
      () => [{ itemId: 'item-bull', detectedAt: '2026-10-29T12:30:00.000Z' }])
    expect(updated.facts).toHaveLength(0)
  })

})
