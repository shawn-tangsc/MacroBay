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

const valueKey = 'US|CORE_CPI|2026-M09'
const updatedAt = '2026-11-28T04:10:00.000Z'

describe('macro calendar manual value override store', () => {
  it('stores what the reader typed, trimmed, beside the source values rather than instead of them', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)

    expect(await store.set({ valueKey, consensus: ' 3.4 ', actual: '3.5', updatedAt }))
      .toEqual({ state: 'saved', override: { valueKey, consensus: { displayValue: '3.4' }, actual: { displayValue: '3.5' }, updatedAt } })
    expect(await store.get(valueKey)).toEqual({
      valueKey, consensus: { displayValue: '3.4' }, actual: { displayValue: '3.5' }, updatedAt
    })
    // The trailing space is not part of the number: the value is stored as the reader would read it.
    expect(storage.rows()[0]?.consensus).toEqual({ displayValue: '3.4' })
  })

  it('keeps a value with one side filled and leaves the other side absent instead of writing a placeholder', async () => {
    const store = createMacroCalendarValueOverrideStore(memoryStorage())
    expect(await store.set({ valueKey, actual: '3.5', updatedAt }))
      .toEqual({ state: 'saved', override: { valueKey, actual: { displayValue: '3.5' }, updatedAt } })
    expect(await store.get(valueKey)).not.toHaveProperty('consensus')
  })

  it('refuses a key that is not exactly three non-empty segments', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)
    for (const bad of ['US|CPI', 'US|CPI|2026-M09|extra', 'US||2026-M09', 'US|CPI| 2026-M09', 'US|CPI|' + 'x'.repeat(65)]) {
      expect(await store.set({ valueKey: bad, actual: '3.5', updatedAt }), bad).toEqual({ state: 'rejected' })
    }
    expect(storage.writeAll).not.toHaveBeenCalled()
  })

  it('removes the whole entry when the reader blanks both sides, so no empty override is written', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)
    await store.set({ valueKey, actual: '3.5', updatedAt })

    expect(await store.set({ valueKey, consensus: '   ', actual: '', updatedAt: '2026-11-28T05:00:00.000Z' })).toEqual({ state: 'cleared' })
    expect(await store.get(valueKey)).toBeUndefined()
    expect(storage.rows()).toEqual([])
    // Blanking both sides of an entry nobody wrote is the same answer, not an error.
    expect(await store.set({ valueKey, updatedAt })).toEqual({ state: 'cleared' })
  })

  it('refuses text it cannot vouch for, and leaves the previous override alone', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)
    await store.set({ valueKey, actual: '3.5', updatedAt })

    for (const bad of [
      { valueKey: '', actual: '3.5', updatedAt },
      { valueKey: 'US|' + 'x'.repeat(200) + '|2026-M09', actual: '3.5', updatedAt },
      { valueKey, actual: '3.5', updatedAt: '2026-11-28 04:10' },
      { valueKey, actual: '3.5', updatedAt: 'yesterday' },
      { valueKey, actual: 'x'.repeat(macroCalendarValueOverridePolicy.displayValueMaxLength + 1), updatedAt },
      // The charset is the store's only rule (units and suffixes are kept as the source prints them);
      // the editor's stricter `^-?\d+(\.\d{1,3})?$` shape is enforced where the reader types.
      { valueKey, actual: '$3.5', updatedAt },
      { valueKey, actual: 3.5, updatedAt },
      { valueKey, consensus: null, updatedAt }
    ]) {
      expect(await store.set(bad as never), JSON.stringify(bad)).toEqual({ state: 'rejected' })
    }
    expect(await store.get(valueKey)).toEqual({ valueKey, actual: { displayValue: '3.5' }, updatedAt })
  })

  it('accepts the source-shaped text the store is meant to keep (units, signs, thousand separators)', async () => {
    const store = createMacroCalendarValueOverrideStore(memoryStorage())
    for (const accepted of ['-0.4', '+2.9%', '1,234.5K', '250 M', '3']) {
      expect(await store.set({ valueKey, actual: accepted, updatedAt }), accepted).toMatchObject({ state: 'saved' })
    }
  })

  it('drops rows already on disk that are not well formed, rather than trusting the file', async () => {
    const store = createMacroCalendarValueOverrideStore(memoryStorage([
      { valueKey, actual: { displayValue: '3.5' }, updatedAt },
      { valueKey: 'US|BLANK|2026-M09', actual: { displayValue: '   ' }, updatedAt },
      { valueKey: 'US|NO_DATE|2026-M09', actual: { displayValue: '1' }, updatedAt: 'nonsense' },
      { valueKey: '', actual: { displayValue: '1' }, updatedAt },
      { valueKey: 'US|EMPTY|2026-M09', updatedAt }
    ]))
    expect((await store.list()).map((entry) => entry.valueKey)).toEqual([valueKey])
  })

  it('keeps at most the policy maximum, dropping the oldest write', async () => {
    const seed: MacroCalendarValueOverride[] = Array.from(
      { length: macroCalendarValueOverridePolicy.maximumOverrides + 2 },
      (_, index) => ({ valueKey: `US|E${index}|2026-M09`, actual: { displayValue: '1' }, updatedAt: `2026-11-${String(1 + (index % 28)).padStart(2, '0')}T00:00:00.${String(index % 1000).padStart(3, '0')}Z` })
    )
    const store = createMacroCalendarValueOverrideStore(memoryStorage(seed))
    const listed = await store.list()
    expect(listed).toHaveLength(macroCalendarValueOverridePolicy.maximumOverrides)
    expect(listed.map((entry) => entry.valueKey)).not.toContain('E0')
  })

  it('lets an override be dropped entirely, idempotently', async () => {
    const storage = memoryStorage()
    const store = createMacroCalendarValueOverrideStore(storage)
    await store.set({ valueKey, actual: '3.5', updatedAt })

    expect(await store.clear(valueKey)).toBe(true)
    expect(await store.get(valueKey)).toBeUndefined()
    const writes = storage.writeAll.mock.calls.length
    expect(await store.clear(valueKey)).toBe(false)
    expect(storage.writeAll.mock.calls.length).toBe(writes)
  })

  it('refuses a write when the file cannot be written, so the cache is not told a lie', async () => {
    const storage = memoryStorage()
    storage.writeAll.mockRejectedValueOnce(new Error('disk full'))
    const store = createMacroCalendarValueOverrideStore(storage)
    await expect(store.set({ valueKey, actual: '3.5', updatedAt })).rejects.toThrow('disk full')
    expect(await store.get(valueKey)).toBeUndefined()
  })
})

describe('the synchronous view a calendar query reads', () => {
  it('seeds from the store once, then answers without touching disk', async () => {
    const storage = memoryStorage([{ valueKey, actual: { displayValue: '3.5' }, updatedAt }])
    const cache = createMacroCalendarValueOverrideCache(createMacroCalendarValueOverrideStore(storage))
    expect(cache.get(valueKey)).toBeUndefined()
    expect(await cache.refresh()).toBe(true)
    expect(cache.get(valueKey)).toEqual({ actual: { displayValue: '3.5' }, updatedAt })
    const reads = storage.readAll.mock.calls.length
    await cache.refresh()
    expect(storage.readAll.mock.calls.length).toBe(reads)
  })

  it('keeps the previous view when the read fails, rather than silently forgetting an override', async () => {
    const storage = memoryStorage([{ valueKey, actual: { displayValue: '3.5' }, updatedAt }])
    const cache = createMacroCalendarValueOverrideCache(createMacroCalendarValueOverrideStore(storage))
    await cache.refresh()
    storage.readAll.mockRejectedValueOnce(new Error('disk gone'))
    const fresh = createMacroCalendarValueOverrideCache(createMacroCalendarValueOverrideStore(storage))
    expect(await fresh.refresh()).toBe(false)
    expect(fresh.get(valueKey)).toBeUndefined()
    // A failing refresh after a successful one keeps what main already knew.
    expect(await cache.refresh()).toBe(true)
    expect(cache.get(valueKey)).toBeDefined()
  })

  it('shows a write immediately and forgets a cleared one', async () => {
    const store = createMacroCalendarValueOverrideStore(memoryStorage())
    const cache = createMacroCalendarValueOverrideCache(store)
    const saved = await store.set({ valueKey, consensus: '3.4', updatedAt })
    if (saved.state !== 'saved') throw new Error('expected a save')
    cache.apply(saved.override)
    expect(cache.get(valueKey)?.consensus?.displayValue).toBe('3.4')
    cache.remove(valueKey)
    expect(cache.get(valueKey)).toBeUndefined()
  })
})
