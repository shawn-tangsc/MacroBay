import { describe, expect, it, vi } from 'vitest'

import {
  createMacroCalendarValueOverrideCache,
  createMacroCalendarValueOverrideStore,
  macroCalendarValueOverridePolicy,
  type MacroCalendarValueOverride
} from './macroCalendarValueOverrideStore'

function memoryStorage(seed: readonly MacroCalendarValueOverride[] = []) {
  let rows = [...seed]
  return {
    readAll: vi.fn(async () => [...rows]),
    writeAll: vi.fn(async (next: MacroCalendarValueOverride[]) => { rows = [...next] }),
    rows: () => rows
  }
}

const eventKey = 'US.CORE_CPI.RELEASE.2026-M09'
const updatedAt = '2026-11-28T04:10:00.000Z'

describe('macro calendar manual value override store', () => {
  it('stores what the reader typed, trimmed, beside the source values rather than instead of them', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)

    expect(await store.set({ eventKey, consensus: ' 3.4 ', actual: '3.5', updatedAt }))
      .toEqual({ state: 'saved', override: { eventKey, consensus: { displayValue: '3.4' }, actual: { displayValue: '3.5' }, updatedAt } })
    expect(await store.get(eventKey)).toEqual({
      eventKey, consensus: { displayValue: '3.4' }, actual: { displayValue: '3.5' }, updatedAt
    })
    // The trailing space is not part of the number: the value is stored as the reader would read it.
    expect(storage.rows()[0]?.consensus).toEqual({ displayValue: '3.4' })
  })

  it('keeps a value with one side filled and leaves the other side absent instead of writing a placeholder', async () => {
    const store = createMacroCalendarValueOverrideStore(memoryStorage())
    expect(await store.set({ eventKey, actual: '3.5', updatedAt }))
      .toEqual({ state: 'saved', override: { eventKey, actual: { displayValue: '3.5' }, updatedAt } })
    expect(await store.get(eventKey)).not.toHaveProperty('consensus')
  })

  it('removes the whole entry when the reader blanks both sides, so no empty override is written', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)
    await store.set({ eventKey, actual: '3.5', updatedAt })

    expect(await store.set({ eventKey, consensus: '   ', actual: '', updatedAt: '2026-11-28T05:00:00.000Z' })).toEqual({ state: 'cleared' })
    expect(await store.get(eventKey)).toBeUndefined()
    expect(storage.rows()).toEqual([])
    // Blanking both sides of an entry nobody wrote is the same answer, not an error.
    expect(await store.set({ eventKey, updatedAt })).toEqual({ state: 'cleared' })
  })

  it('refuses text it cannot vouch for, and leaves the previous override alone', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)
    await store.set({ eventKey, actual: '3.5', updatedAt })

    for (const bad of [
      { eventKey: '', actual: '3.5', updatedAt },
      { eventKey: 'x'.repeat(200), actual: '3.5', updatedAt },
      { eventKey, actual: '3.5', updatedAt: '2026-11-28 04:10' },
      { eventKey, actual: '3.5', updatedAt: 'yesterday' },
      { eventKey, actual: 'x'.repeat(macroCalendarValueOverridePolicy.displayValueMaxLength + 1), updatedAt },
      // The charset is the store's only rule (units and suffixes are kept as the source prints them);
      // the editor's stricter `^-?\d+(\.\d{1,3})?$` shape is enforced where the reader types.
      { eventKey, actual: '$3.5', updatedAt },
      { eventKey, actual: 3.5, updatedAt },
      { eventKey, consensus: null, updatedAt }
    ]) {
      expect(await store.set(bad as never), JSON.stringify(bad)).toEqual({ state: 'rejected' })
    }
    expect(await store.get(eventKey)).toEqual({ eventKey, actual: { displayValue: '3.5' }, updatedAt })
  })

  it('accepts the source-shaped text the store is meant to keep (units, signs, thousand separators)', async () => {
    const store = createMacroCalendarValueOverrideStore(memoryStorage())
    for (const accepted of ['-0.4', '+2.9%', '1,234.5K', '250 M', '3']) {
      expect(await store.set({ eventKey, actual: accepted, updatedAt }), accepted).toMatchObject({ state: 'saved' })
    }
  })

  it('drops rows already on disk that are not well formed, rather than trusting the file', async () => {
    const store = createMacroCalendarValueOverrideStore(memoryStorage([
      { eventKey, actual: { displayValue: '3.5' }, updatedAt },
      { eventKey: 'blank', actual: { displayValue: '   ' }, updatedAt },
      { eventKey: 'no-date', actual: { displayValue: '1' }, updatedAt: 'nonsense' },
      { eventKey: '', actual: { displayValue: '1' }, updatedAt },
      { eventKey: 'empty-object', updatedAt }
    ]))
    expect((await store.list()).map((entry) => entry.eventKey)).toEqual([eventKey])
  })

  it('keeps at most the policy maximum, dropping the oldest write', async () => {
    const seed: MacroCalendarValueOverride[] = Array.from(
      { length: macroCalendarValueOverridePolicy.maximumOverrides + 2 },
      (_, index) => ({ eventKey: `E${index}`, actual: { displayValue: '1' }, updatedAt: `2026-11-${String(1 + (index % 28)).padStart(2, '0')}T00:00:00.${String(index % 1000).padStart(3, '0')}Z` })
    )
    const store = createMacroCalendarValueOverrideStore(memoryStorage(seed))
    const listed = await store.list()
    expect(listed).toHaveLength(macroCalendarValueOverridePolicy.maximumOverrides)
    expect(listed.map((entry) => entry.eventKey)).not.toContain('E0')
  })

  it('lets an override be dropped entirely, idempotently', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)
    await store.set({ eventKey, actual: '3.5', updatedAt })

    expect(await store.clear(eventKey)).toBe(true)
    expect(await store.get(eventKey)).toBeUndefined()
    const writes = storage.writeAll.mock.calls.length
    expect(await store.clear(eventKey)).toBe(false)
    expect(storage.writeAll.mock.calls.length).toBe(writes)
  })

  it('refuses a write when the file cannot be written, so the cache is not told a lie', async () => {
    const storage = memoryStorage()
    storage.writeAll.mockRejectedValueOnce(new Error('disk full'))
    const store = createMacroCalendarValueOverrideStore(storage)
    await expect(store.set({ eventKey, actual: '3.5', updatedAt })).rejects.toThrow('disk full')
    expect(await store.get(eventKey)).toBeUndefined()
  })
})

describe('the synchronous view a calendar query reads', () => {
  it('seeds from the store once, then answers without touching disk', async () => {
    const storage = memoryStorage([{ eventKey, actual: { displayValue: '3.5' }, updatedAt }])
    const cache = createMacroCalendarValueOverrideCache(createMacroCalendarValueOverrideStore(storage))
    expect(cache.get(eventKey)).toBeUndefined()
    expect(await cache.refresh()).toBe(true)
    expect(cache.get(eventKey)).toEqual({ actual: { displayValue: '3.5' }, updatedAt })
    const reads = storage.readAll.mock.calls.length
    await cache.refresh()
    expect(storage.readAll.mock.calls.length).toBe(reads)
  })

  it('keeps the previous view when the read fails, rather than silently forgetting an override', async () => {
    const storage = memoryStorage([{ eventKey, actual: { displayValue: '3.5' }, updatedAt }])
    const cache = createMacroCalendarValueOverrideCache(createMacroCalendarValueOverrideStore(storage))
    await cache.refresh()
    storage.readAll.mockRejectedValueOnce(new Error('disk gone'))
    const fresh = createMacroCalendarValueOverrideCache(createMacroCalendarValueOverrideStore(storage))
    expect(await fresh.refresh()).toBe(false)
    expect(fresh.get(eventKey)).toBeUndefined()
    // A failing refresh after a successful one keeps what main already knew.
    expect(await cache.refresh()).toBe(true)
    expect(cache.get(eventKey)).toBeDefined()
  })

  it('shows a write immediately and forgets a cleared one', async () => {
    const store = createMacroCalendarValueOverrideStore(memoryStorage())
    const cache = createMacroCalendarValueOverrideCache(store)
    const saved = await store.set({ eventKey, consensus: '3.4', updatedAt })
    if (saved.state !== 'saved') throw new Error('expected a save')
    cache.apply(saved.override)
    expect(cache.get(eventKey)?.consensus?.displayValue).toBe('3.4')
    cache.remove(eventKey)
    expect(cache.get(eventKey)).toBeUndefined()
  })
})
