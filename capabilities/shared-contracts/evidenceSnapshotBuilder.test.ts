import { describe, expect, it } from 'vitest'

import type { IntelligenceItem } from '@capabilities/intelligence'
import { buildEvidenceExcerpt, buildEvidenceRef } from './evidenceSnapshotBuilder'

/** 夹具绑定：共享机制不内置读口版本号与哈希实现，由调用方注入。 */
const SCHEMA_VERSION = 7
const hashExcerpt = (input: { summary: string; detectedAt: string; sourceId: string }): string =>
  `fixture:${input.sourceId}:${input.detectedAt}:${input.summary}`

function sampleItem(overrides: Partial<IntelligenceItem> = {}): IntelligenceItem {
  return {
    itemId: 'item-1',
    primaryRawRecordId: 'raw-1',
    canonicalDedupeKey: 'dedupe-1',
    sourceId: 'binance-announcements',
    eventType: 'listing',
    title: 'Listing update',
    summary: 'BTC listing announced with api_key=secret-value in body',
    sourceCategory: 'exchange-announcement',
    sourceTrust: 'high',
    detectedAt: '2026-07-08T09:00:00.000Z',
    publishedAt: '2026-07-08T08:30:00.000Z',
    timelineStatus: 'evaluated',
    normalizerVersion: 'v1',
    ...overrides
  }
}

describe('evidenceSnapshotBuilder', () => {
  it('builds stable evidence refs with renderer-safe summaries', () => {
    const ref = buildEvidenceRef({
      item: sampleItem(),
      asOf: '2026-07-08T10:00:00.000Z',
      schemaVersion: SCHEMA_VERSION,
      hashExcerpt
    })
    expect(ref).toMatchObject({
      evidenceRefId: 'item-1',
      sourceId: 'binance-announcements',
      visibleAt: '2026-07-08T09:00:00.000Z',
      schemaVersion: SCHEMA_VERSION,
      caveats: [],
      rendererSafeSummary: expect.stringContaining('[REDACTED]')
    })
    expect(ref?.rendererSafeSummary).not.toContain('secret-value')
    expect(ref?.excerptHash).toBe(
      hashExcerpt({
        summary: ref!.rendererSafeSummary,
        detectedAt: ref!.detectedAt,
        sourceId: ref!.sourceId
      })
    )
  })

  it('rejects evidence with visibleAt after asOf', () => {
    const ref = buildEvidenceRef({
      item: sampleItem({ detectedAt: '2026-07-08T11:00:00.000Z' }),
      asOf: '2026-07-08T10:00:00.000Z',
      schemaVersion: SCHEMA_VERSION,
      hashExcerpt
    })
    expect(ref).toBeNull()
  })

  it('bounds excerpt length and omits raw payload fields', () => {
    const excerpt = buildEvidenceExcerpt({
      item: sampleItem({ summary: 'x'.repeat(800) }),
      asOf: '2026-07-08T10:00:00.000Z',
      schemaVersion: SCHEMA_VERSION,
      hashExcerpt,
      maxExcerptChars: 100
    })

    expect(excerpt?.excerpt?.length).toBeLessThanOrEqual(100)
    expect(excerpt?.evidenceRef.caveats).toEqual([])
    expect(excerpt?.evidenceRef.schemaVersion).toBe(SCHEMA_VERSION)
  })
})
