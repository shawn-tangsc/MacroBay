import { describe, expect, it, vi } from 'vitest'

import { posterWindowRequest, resolvePosterEntry } from './posterWindowEntry'

function loader(): () => Promise<unknown> {
  return vi.fn(async () => undefined)
}

describe('posterWindowRequest', () => {
  it('requires window=poster and both product and entry', () => {
    expect(posterWindowRequest(new URLSearchParams('window=poster&product=market-intelligence&entry=briefing.briefing-poster')))
      .toEqual({ product: 'market-intelligence', entry: 'briefing.briefing-poster' })
    expect(posterWindowRequest(new URLSearchParams('window=main&product=market-intelligence&entry=x'))).toBeNull()
    expect(posterWindowRequest(new URLSearchParams('window=poster&product=&entry=x'))).toBeNull()
    expect(posterWindowRequest(new URLSearchParams('window=poster&product=market-intelligence&entry='))).toBeNull()
  })
})

describe('resolvePosterEntry', () => {
  it('looks up a capability window entry by its global id, with product as context only', () => {
    const capability = loader()
    const resolution = resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing.briefing-poster' },
      { 'briefing.briefing-poster': capability },
      []
    )
    expect(resolution).toEqual({ kind: 'capability', load: capability })
  })

  it('takes the capability entry even when the product context is not its capability id', () => {
    const capability = loader()
    const resolution = resolvePosterEntry(
      { product: 'some-other-product', entry: 'briefing.briefing-poster' },
      { 'briefing.briefing-poster': capability },
      []
    )
    expect(resolution.kind).toBe('capability')
  })

  it('prefers the capability table over the legacy product entry for the same request', () => {
    const capability = loader()
    const legacy = loader()
    const resolution = resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing.briefing-poster' },
      { 'briefing.briefing-poster': capability },
      [{ id: 'market-intelligence.briefing.briefing-poster', load: legacy }]
    )
    expect(resolution).toEqual({ kind: 'capability', load: capability })
  })

  it('falls back to the legacy product entry while briefing still uses it in S1', () => {
    const legacy = loader()
    const resolution = resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing-poster' },
      {},
      [{ id: 'market-intelligence.briefing-poster', load: legacy }]
    )
    expect(resolution).toEqual({ kind: 'product-default', load: legacy })
  })

  it('reports not-found when neither table has the entry, without building a key from the entry alone', () => {
    const resolution = resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing-poster' },
      {},
      [{ id: 'other.briefing-poster', load: loader() }]
    )
    expect(resolution).toEqual({ kind: 'not-found' })
  })

  it('does not match a legacy product entry by a bare entry id without the product prefix', () => {
    const resolution = resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing-poster' },
      {},
      [{ id: 'briefing-poster', load: loader() }]
    )
    expect(resolution).toEqual({ kind: 'not-found' })
  })
})
