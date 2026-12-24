import { describe, expect, it, vi } from 'vitest'

import { createRawRecordStore } from './rawRecordStore'

describe('rawRecordStore', () => {
  it('prevents duplicate raw records for the same source dedupe key', () => {
    const store = createRawRecordStore()
    const first = store.appendRawRecord(baseInput())
    const second = store.appendRawRecord(baseInput())

    expect(first).toBeTruthy()
    expect(second).toBeUndefined()
    expect(store.listSafeSummaries()).toHaveLength(1)
  })

  it('persists payload hash', () => {
    const store = createRawRecordStore()
    const record = store.appendRawRecord({ ...baseInput(), payloadHash: 'hash-123' })
    expect(record?.payloadHash).toBe('hash-123')
  })

  it('accepts inline and file payload refs', () => {
    const store = createRawRecordStore()
    const inline = store.appendRawRecord({
      ...baseInput(),
      sourceDedupeKey: 'inline-1',
      payloadRefType: 'inline',
      payloadBody: '{"id":1}'
    })
    const file = store.appendRawRecord({
      ...baseInput(),
      sourceDedupeKey: 'file-1',
      payloadRefType: 'file',
      payloadFileRef: 'payload-abc.bin'
    })

    expect(inline?.payloadRefType).toBe('inline')
    expect(file?.payloadFileRef).toBe('payload-abc.bin')
  })

  it('supports append-safe processing state transitions', () => {
    const store = createRawRecordStore()
    const record = store.appendRawRecord(baseInput())
    expect(record?.processingState).toBe('received')

    const parsed = store.markParsed(record!.rawRecordId)
    const normalized = store.markNormalized(record!.rawRecordId)

    expect(parsed?.processingState).toBe('parsed')
    expect(normalized?.processingState).toBe('normalized')
  })

  it('does not return raw payload bodies or local archive paths from safe list queries', () => {
    const store = createRawRecordStore()
    store.appendRawRecord({
      ...baseInput(),
      payloadBody: 'secret-payload-body',
      payloadFileRef: '/private/archive/secret.bin'
    })

    const summaries = store.listSafeSummaries()
    expect(summaries[0]).not.toHaveProperty('payloadBody')
    expect(summaries[0]).not.toHaveProperty('payloadFileRef')
    expect(JSON.stringify(summaries)).not.toContain('secret-payload-body')
    expect(JSON.stringify(summaries)).not.toContain('/private/archive/secret.bin')
  })

  it('marks ignored records as terminal and excludes them from unprocessed queue', () => {
    const store = createRawRecordStore()
    const record = store.appendRawRecord(baseInput())
    store.markParsed(record!.rawRecordId)
    const ignored = store.markIgnored(record!.rawRecordId, {
      ignoredReasonCode: 'scope-not-matched',
      classifierVersion: 'p0-core-v1',
      classifierNotes: 'unrelated-enforcement'
    })

    expect(ignored?.processingState).toBe('ignored')
    expect(ignored?.errorMessage).toBe('scope-not-matched')
    expect(store.listUnprocessed()).toHaveLength(0)
    expect(JSON.stringify(store.listSafeSummaries())).not.toContain('secret')
  })

  it('still dedupes ignored records by source dedupe key', () => {
    const store = createRawRecordStore()
    const first = store.appendRawRecord(baseInput())
    store.markIgnored(first!.rawRecordId, {
      ignoredReasonCode: 'noise-policy-filtered',
      classifierVersion: 'p0-core-v1'
    })
    const second = store.appendRawRecord(baseInput())
    expect(second).toBeUndefined()
  })

  it('defaults generic records, excludes macro records from the generic queue, and scopes internal reads by owner', () => {
    const store = createRawRecordStore({
      snapshot: {
        sequence: 1,
        records: [{
          ...baseInput(),
          rawRecordId: 'raw-1',
          detectedAt: '2026-08-01T00:00:00.000Z',
          // 快照里的行是**完整记录**（与 append 的入参不同），加工归属必填。
          processingOwner: 'generic-intelligence',
          processingState: 'received',
          storageTier: 'hot',
          archiveStatus: 'none'
        }]
      }
    })
    const generic = store.appendRawRecord({ ...baseInput(), sourceDedupeKey: 'generic-2' })
    const macro = store.appendRawRecord({
      ...baseInput(),
      sourceDedupeKey: 'macro-1',
      processingOwner: 'macro-calendar',
      payloadBody: 'macro-only-payload'
    })

    expect(store.getRawRecord('raw-1')?.processingOwner).toBe('generic-intelligence')
    expect(generic?.processingOwner).toBe('generic-intelligence')
    // 待办**最新在前**（2026-11-21）：以前是追加顺序，最旧的一批永远占着窗口头部。
    expect(store.listUnprocessed().map((record) => record.rawRecordId)).toEqual([generic?.rawRecordId, 'raw-1'])
    // 省略 limit 时返回全部（积压诊断要数全量）；给了 limit 只返回前 N 条。
    expect(store.listUnprocessed(1).map((record) => record.rawRecordId)).toEqual([generic?.rawRecordId])
    expect(store.listByProcessingOwner('macro-calendar', 10)).toEqual([macro])
    expect(store.listSafeSummaries().map((summary) => summary.rawRecordId)).toEqual(['raw-1', generic?.rawRecordId])
    expect(store.listSafeSummaries().map((summary) => summary.rawRecordId)).not.toContain(macro?.rawRecordId)
    expect(JSON.stringify(store.listSafeSummaries())).not.toContain('macro-only-payload')
  })

  it('inspects snapshot size without returning record bodies or archive paths', () => {
    const store = createRawRecordStore()
    store.appendRawRecord({
      ...baseInput(),
      processingOwner: 'macro-calendar',
      payloadBody: 'private-evidence-body',
      payloadFileRef: '/private/evidence.bin'
    })

    const inspection = store.inspectSnapshot()

    expect(inspection.recordCount).toBe(1)
    expect(inspection.serializedBytes).toBeGreaterThan(Buffer.byteLength('private-evidence-body'))
    expect(inspection.macroCalendarInlineBodyBytes).toBe(Buffer.byteLength('private-evidence-body'))
    expect(JSON.stringify(inspection)).not.toMatch(/private-evidence|\.bin/)
  })

  it('restores the previous payload reference when archive metadata persistence fails', () => {
    let failWrites = false
    const writeAllSync = vi.fn(() => {
      if (failWrites) throw new Error('storage unavailable')
    })
    const store = createRawRecordStore({
      storage: { readAll: async () => ({ records: [], sequence: 0 }), writeAll: async () => {}, writeAllSync }
    })
    const record = store.appendRawRecord({ ...baseInput(), payloadBody: 'only-copy' })!
    failWrites = true

    expect(() => store.updateArchiveRef(record.rawRecordId, {
      payloadRefType: 'file', payloadFileRef: 'hash.bin', payloadCodec: 'plain', payloadBody: undefined,
      archiveStatus: 'archived', storageTier: 'warm'
    })).toThrow('storage unavailable')
    expect(store.getRawRecord(record.rawRecordId)).toMatchObject({
      payloadRefType: 'inline', payloadBody: 'only-copy', archiveStatus: 'none', storageTier: 'hot'
    })
  })

  it('persists a batch of archive references once and rolls the whole batch back on failure', () => {
    let failWrites = false
    const writeAllSync = vi.fn(() => {
      if (failWrites) throw new Error('storage unavailable')
    })
    const store = createRawRecordStore({
      storage: { readAll: async () => ({ records: [], sequence: 0 }), writeAll: async () => {}, writeAllSync }
    })
    const first = store.appendRawRecord({ ...baseInput(), sourceDedupeKey: 'first', payloadBody: 'first-body' })!
    const second = store.appendRawRecord({ ...baseInput(), sourceDedupeKey: 'second', payloadBody: 'second-body' })!
    writeAllSync.mockClear()

    const patch = (payloadFileRef: string) => ({
      payloadRefType: 'file' as const, payloadFileRef, payloadCodec: 'plain' as const,
      archiveStatus: 'archived' as const, storageTier: 'warm' as const
    })
    expect(store.updateArchiveRefs([
      { rawRecordId: first.rawRecordId, patch: patch('first.bin') },
      { rawRecordId: second.rawRecordId, patch: patch('second.bin') }
    ])).toHaveLength(2)
    expect(writeAllSync).toHaveBeenCalledOnce()

    failWrites = true
    expect(() => store.updateArchiveRefs([
      { rawRecordId: first.rawRecordId, patch: { ...patch('next-first.bin'), payloadBody: 'first-body' } },
      { rawRecordId: second.rawRecordId, patch: { ...patch('next-second.bin'), payloadBody: 'second-body' } }
    ])).toThrow('storage unavailable')
    expect(store.getRawRecord(first.rawRecordId)?.payloadFileRef).toBe('first.bin')
    expect(store.getRawRecord(second.rawRecordId)?.payloadFileRef).toBe('second.bin')
  })
})

describe('rawRecordStore payload read-back after externalization', () => {
  const append = (store: ReturnType<typeof createRawRecordStore>, key: string, overrides: Record<string, unknown>) =>
    store.appendRawRecord({ ...baseInput(), sourceDedupeKey: key, ...overrides })!

  it('reads an inline body directly and a file body through the injected reader', () => {
    const readPayload = vi.fn(({ fileRef, expectedHash }: { fileRef: string; expectedHash?: string }) =>
      ({ state: 'found' as const, body: `${fileRef}:${expectedHash ?? 'no-hash'}` }))
    const store = createRawRecordStore({ readPayload })
    const inline = append(store, 'inline', { payloadRefType: 'inline', payloadBody: '{"a":1}', payloadHash: 'h1' })
    const file = append(store, 'file', { payloadRefType: 'file', payloadFileRef: 'f1.bin', payloadHash: 'h2' })

    expect(store.readPayloadBody(inline)).toEqual({ state: 'inline', body: '{"a":1}' })
    expect(store.readPayloadBody(file)).toEqual({ state: 'file', body: 'f1.bin:h2' })
    // hash 一起交给读取器校验：内容被换掉时不能静默当原文。
    expect(readPayload).toHaveBeenCalledWith({ fileRef: 'f1.bin', expectedHash: 'h2' })
  })

  it('replaces a payload in place by rawRecordId after checking the old hash: keeps id/dedupe key/detectedAt, resets to received', () => {
    const store = createRawRecordStore({ now: () => '2026-12-24T00:00:00.000Z' })
    const first = store.appendRawRecord({
      ...baseInput(),
      payloadBody: '{"v":1}',
      payloadHash: 'h1',
      payloadMetaJson: '{"old":true}'
    })!
    store.markParsed(first.rawRecordId)
    store.markIgnored(first.rawRecordId, {
      ignoredReasonCode: 'opinion-material-only',
      classifierVersion: 'v1',
      classifierNotes: 'x'
    })
    const replaced = store.replaceRawRecordPayload({
      rawRecordId: first.rawRecordId,
      expectedPayloadHash: 'h1',
      payloadBody: '{"v":2,"media":[]}',
      payloadHash: 'h2',
      parserVersion: 'rss-v2',
      payloadMetaJson: '{"new":true}'
    })!
    expect(replaced.rawRecordId).toBe(first.rawRecordId)
    expect(replaced.sourceDedupeKey).toBe(first.sourceDedupeKey)
    expect(replaced.detectedAt).toBe(first.detectedAt)
    expect(replaced.parserVersion).toBe('rss-v2')
    expect(replaced.payloadMetaJson).toBe('{"new":true}')
    expect(replaced.processingState).toBe('received')
    expect(replaced.errorMessage).toBeUndefined()
    expect(store.listBySourceId('coindesk-rss')).toHaveLength(1)
    expect(store.findBySourceDedupeKey('coindesk-rss', 'guid-1')?.rawRecordId).toBe(first.rawRecordId)
    expect(store.readPayloadBody(replaced)).toEqual({ state: 'inline', body: '{"v":2,"media":[]}' })
    expect(store.replaceRawRecordPayload({
      rawRecordId: first.rawRecordId,
      expectedPayloadHash: 'h1',
      payloadBody: '{"v":3}',
      payloadHash: 'h3',
      parserVersion: 'rss-v3'
    })).toBeUndefined()
    expect(store.readPayloadBody(store.findBySourceDedupeKey('coindesk-rss', 'guid-1')!)).toEqual({ state: 'inline', body: '{"v":2,"media":[]}' })
    expect(store.replaceRawRecordPayload({
      rawRecordId: 'raw-missing',
      expectedPayloadHash: 'h2',
      payloadBody: '{"v":3}',
      payloadHash: 'h3',
      parserVersion: 'rss-v3'
    })).toBeUndefined()
  })

  it('rewrites an externalized payload file, keeps the old record when the new write fails, and frees the old file on success', () => {
    const written: string[] = []
    const bodies = new Map<string, string>()
    const deleted: string[] = []
    let failNext = false
    const store = createRawRecordStore({
      payloadDirectory: '/payloads',
      writeVerifiedPayload: ({ body }) => {
        if (failNext) return { state: 'failed', reason: 'disk-full' }
        const fileRef = `payload-${written.length + 1}.bin`
        written.push(`${fileRef}:${body}`)
        bodies.set(fileRef, body)
        return { state: 'written', fileRef }
      },
      readPayload: ({ fileRef }) => {
        const body = bodies.get(fileRef)
        return body === undefined ? { state: 'missing' as const } : { state: 'found' as const, body }
      },
      deletePayload: (fileRef) => { deleted.push(fileRef); return 1 }
    })
    const first = store.appendRawRecord({ ...baseInput(), payloadBody: '{"fresh":1}', payloadHash: 'h0' })!
    expect(first.payloadRefType).toBe('file')
    expect(first.payloadFileRef).toBe('payload-1.bin')
    expect(store.readPayloadBody(first)).toEqual({ state: 'file', body: '{"fresh":1}' })

    failNext = true
    expect(store.replaceRawRecordPayload({
      rawRecordId: first.rawRecordId,
      expectedPayloadHash: 'h0',
      payloadBody: '{"broken":1}',
      payloadHash: 'h3',
      parserVersion: 'rss-v2'
    })).toBeUndefined()
    expect(store.readPayloadBody(store.findBySourceDedupeKey('coindesk-rss', 'guid-1')!)).toEqual({ state: 'file', body: '{"fresh":1}' })
    failNext = false

    const replaced = store.replaceRawRecordPayload({
      rawRecordId: first.rawRecordId,
      expectedPayloadHash: 'h0',
      payloadBody: '{"v":2}',
      payloadHash: 'h2',
      parserVersion: 'rss-v2'
    })!
    expect(replaced.rawRecordId).toBe(first.rawRecordId)
    expect(replaced.payloadFileRef).toBe('payload-2.bin')
    expect(deleted).toEqual(['payload-1.bin'])
    expect(store.readPayloadBody(replaced)).toEqual({ state: 'file', body: '{"v":2}' })
    expect(store.listBySourceId('coindesk-rss')).toHaveLength(1)
  })

  it('keeps missing and hash-mismatch apart, and never guesses when there is no reader', () => {
    const readPayload = vi.fn(({ fileRef }: { fileRef: string }) => fileRef === 'gone.bin'
      ? { state: 'missing' as const }
      : { state: 'hash-mismatch' as const })
    const store = createRawRecordStore({ readPayload })
    expect(store.readPayloadBody(append(store, 'gone', { payloadRefType: 'file', payloadFileRef: 'gone.bin' }))).toEqual({ state: 'missing' })
    expect(store.readPayloadBody(append(store, 'bad', { payloadRefType: 'file', payloadFileRef: 'bad.bin' }))).toEqual({ state: 'hash-mismatch' })

    const noReader = createRawRecordStore()
    expect(noReader.readPayloadBody(append(noReader, 'lone', { payloadRefType: 'file', payloadFileRef: 'a.bin' }))).toEqual({ state: 'missing' })
  })
})

function baseInput() {
  return {
    sourceId: 'coindesk-rss',
    runId: 'run-1',
    payloadFormat: 'rss-item' as const,
    payloadRefType: 'inline' as const,
    payloadHash: 'abc',
    sourceDedupeKey: 'guid-1',
    parserVersion: 'rss-v1'
  }
}
