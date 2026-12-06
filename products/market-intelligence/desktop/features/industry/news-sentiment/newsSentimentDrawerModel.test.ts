import { describe, expect, it } from 'vitest'

import type { NewsSentimentView } from '../../../../service/intelligence/news-sentiment/newsSentimentQuery'
import { drawerSourceOptions } from './newsSentimentDrawerModel'

const view = {
  state: 'available',
  asOf: '2026-10-24T13:00:00.000Z',
  generatedAt: '2026-10-24T13:00:00.000Z',
  window: '7d',
  availableSources: [
    { sourceId: 'coindesk-rss', sourceName: 'CoinDesk' },
    { sourceId: 'federal-reserve-rss', sourceName: 'Federal Reserve' }
  ],
  items: [
    { itemId: 'a', sourceId: 'coindesk-rss', sourceName: 'CoinDesk' },
    // A source that left the registry but still has rows in this window: its rows must stay reachable.
    { itemId: 'b', sourceId: 'retired-feed', sourceName: 'Retired feed' }
  ],
  caveats: []
} as unknown as NewsSentimentView

describe('drawerSourceOptions', () => {
  it('offers every configured source, then the ones only the rows know about', () => {
    expect(drawerSourceOptions(view, 'All sources')).toEqual([
      { value: 'all', label: 'All sources' },
      { value: 'coindesk-rss', label: 'CoinDesk' },
      { value: 'federal-reserve-rss', label: 'Federal Reserve' },
      { value: 'retired-feed', label: 'Retired feed' }
    ])
  })

  it('does not repeat a source that is both configured and present in the rows', () => {
    const options = drawerSourceOptions(view, 'All sources')
    expect(options.filter((option) => option.value === 'coindesk-rss')).toHaveLength(1)
  })

  it('offers only "all" when there is no view yet', () => {
    expect(drawerSourceOptions(undefined, 'All sources')).toEqual([{ value: 'all', label: 'All sources' }])
  })
})
