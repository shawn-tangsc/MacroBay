import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { sha256Hex } from './sha256Hex'

describe('sha256Hex', () => {
  it('matches node:crypto sha256 for ASCII, UTF-8 and multi-block inputs', () => {
    const samples = [
      '',
      'US|US.CPI.NSA.YOY|2026-11|2026-12-18',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'a'.repeat(1000),
      '国家|指标|2026-11|2026-12-18'
    ]
    for (const sample of samples) {
      const expected = createHash('sha256').update(sample).digest('hex')
      expect(sha256Hex(sample), sample).toBe(expected)
    }
  })
})
