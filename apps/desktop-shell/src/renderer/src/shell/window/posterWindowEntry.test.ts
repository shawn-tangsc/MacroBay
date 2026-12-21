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
      { 'briefing.briefing-poster': capability }
    )
    expect(resolution).toBe(capability)
  })

  it('takes the capability entry even when the product context is not its capability id', () => {
    const capability = loader()
    const resolution = resolvePosterEntry(
      { product: 'some-other-product', entry: 'briefing.briefing-poster' },
      { 'briefing.briefing-poster': capability }
    )
    expect(resolution).toBe(capability)
  })

  it('matches by the entry global id alone, never by a product-prefixed key', () => {
    const capability = loader()
    expect(resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing.briefing-poster' },
      { 'briefing.briefing-poster': capability, 'market-intelligence.briefing.briefing-poster': loader() }
    )).toBe(capability)
  })

  it('does not resolve the old product entry id any more', () => {
    expect(resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing-poster' },
      {
        'briefing.briefing-poster': loader(),
        'market-intelligence.briefing-poster': loader()
      }
    )).toBeUndefined()
  })

  it('reports not-found when the capability table lacks the entry', () => {
    expect(resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing.briefing-poster' },
      { 'other.entry': loader() }
    )).toBeUndefined()
  })

  it('reports not-found for an empty loader table', () => {
    expect(resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing.briefing-poster' },
      {}
    )).toBeUndefined()
  })

  it('never strips or rewrites the entry id into a product-prefixed one', () => {
    expect(resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing.briefing-poster' },
      { 'market-intelligence.briefing.briefing-poster': loader() }
    )).toBeUndefined()
  })

  it('returns undefined for an entry that only looks like a legacy product id', () => {
    expect(resolvePosterEntry(
      { product: 'market-intelligence', entry: 'briefing-poster' },
      {}
    )).toBeUndefined()
  })
})
