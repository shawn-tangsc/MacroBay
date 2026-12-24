import { describe, expect, it } from 'vitest'

import { signalLedgerBaseKey, signalLedgerKeyVariants } from './signalLedgerKeys'

describe('signalLedgerBaseKey：读账本前剥掉派生后缀', () => {
  it('returns the base key unchanged for plain keys and strips backoff/cooldown/batch-refused/retryN', () => {
    expect(signalLedgerBaseKey('item:abc')).toBe('item:abc')
    expect(signalLedgerBaseKey('story:2026-12-24:item-1')).toBe('story:2026-12-24:item-1')
    expect(signalLedgerBaseKey('item:abc#backoff')).toBe('item:abc')
    expect(signalLedgerBaseKey('item:abc#cooldown')).toBe('item:abc')
    expect(signalLedgerBaseKey('item:abc#batch-refused')).toBe('item:abc')
    expect(signalLedgerBaseKey('item:abc:retry1')).toBe('item:abc')
    expect(signalLedgerBaseKey('story:2026-12-24:item-1:retry1')).toBe('story:2026-12-24:item-1')
    expect(signalLedgerBaseKey('item:abc#backoff:retry1')).toBe('item:abc')
    expect(signalLedgerBaseKey('')).toBe('')
  })
})

describe('signalLedgerKeyVariants', () => {
  it('includes the retry and batch-refused variants so latest-ledger reads find them', () => {
    expect(signalLedgerKeyVariants('item:abc')).toEqual([
      'item:abc', 'item:abc#backoff', 'item:abc#cooldown', 'item:abc#batch-refused', 'item:abc:retry1'
    ])
  })
})
