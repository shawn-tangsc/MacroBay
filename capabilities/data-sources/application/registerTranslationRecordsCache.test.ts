import { describe, expect, it } from 'vitest'

import { registerTranslationRecordsCache } from './registerTranslationRecordsCache'

describe('translation records cache registration', () => {
  it('registers the derived cache and reports compaction as the bytes it actually freed', async () => {
    let records = [
      { translatedAt: '2026-01-01T00:00:00.000Z', titleTranslated: 'x'.repeat(600) },
      { translatedAt: '2026-01-01T00:00:00.000Z', titleTranslated: 'y'.repeat(600) }
    ] as never[]
    const translation = {
      listRecords: async () => records,
      replaceRecords: async (next: readonly unknown[]) => { records = [...next] as never[] },
      previewCompaction: async () => ({ removedCount: 2, next: [] }),
      compactDerivedRecords: async () => { records = []; return { removedCount: 2 } }
    }
    const registrations: Array<{ productId: string; registration: Record<string, unknown> }> = []
    registerTranslationRecordsCache({
      productId: 'market-intelligence',
      registerProductCache: (productId, registration) => {
        registrations.push({ productId, registration: registration as unknown as Record<string, unknown> })
        return () => undefined
      },
      translation: translation as never
    })
    const registration = registrations[0]!.registration
    expect(registration).toMatchObject({
      cacheId: 'market-intelligence.translation-records',
      clearable: true,
      compactable: true
    })
    const provider = registration.provider as {
      compact: (input: { dryRun?: boolean }) => Promise<Record<string, unknown>>
    }
    const before = await translation.listRecords()
    const bytesBefore = Buffer.byteLength(JSON.stringify(before), 'utf8')
    const preview = await provider.compact({ dryRun: true })
    expect(preview).toMatchObject({ dryRun: true, status: 'skipped', removedRecords: 2 })
    expect(await translation.listRecords()).toEqual(before)
    const result = await provider.compact({ dryRun: false })
    const after = await translation.listRecords()
    expect(after).toEqual([])
    expect(result).toMatchObject({ operation: 'compact', dryRun: false, removedRecords: 2 })
    expect(result.removedBytes).toBe(bytesBefore - Buffer.byteLength(JSON.stringify(after), 'utf8'))
    expect(preview.removedBytes).toBe(result.removedBytes)
  })
})
