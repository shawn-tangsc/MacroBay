import { describe, expect, it } from 'vitest'

import { canonicalJsonHash } from '@platform/ai/product-tools/productAgentToolHash'
import type { IntelligenceItem } from '@capabilities/intelligence'
import { MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION } from '@capabilities/intelligence/browser'
import { buildEvidenceExcerpt, buildEvidenceRef } from './evidenceSnapshotBuilder'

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

/**
 * 旧路径是兼容薄壳：组装/脱敏/可见性行为断言已随机制迁到
 * `capabilities/shared-contracts/evidenceSnapshotBuilder.test.ts`（夹具绑定）；这里只核对壳注入了
 * 本读口的契约版本号与 `node:crypto` 规范化哈希。
 */
describe('evidenceSnapshotBuilder shell binds schema version and excerpt hashing', () => {
  it('stamps the read-model schema version and hashes the rendered summary', () => {
    const ref = buildEvidenceRef({ item: sampleItem(), asOf: '2026-07-08T10:00:00.000Z' })
    expect(ref?.schemaVersion).toBe(MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION)
    expect(ref?.excerptHash).toBe(
      canonicalJsonHash({
        summary: ref!.rendererSafeSummary,
        detectedAt: ref!.detectedAt,
        sourceId: ref!.sourceId
      }).sha256
    )
  })

  it('forwards the excerpt query with the same binding', () => {
    const excerpt = buildEvidenceExcerpt({
      item: sampleItem({ summary: 'x'.repeat(800) }),
      asOf: '2026-07-08T10:00:00.000Z',
      maxExcerptChars: 100
    })

    expect(excerpt?.excerpt?.length).toBeLessThanOrEqual(100)
    expect(excerpt?.evidenceRef.schemaVersion).toBe(MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION)
    expect(excerpt?.evidenceRef.excerptHash).toEqual(expect.any(String))
  })
})
