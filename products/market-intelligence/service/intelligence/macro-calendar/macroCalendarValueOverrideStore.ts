import { readJsonFileRecovering, writeJsonFileAtomically } from '@platform/storage/jsonFileStorage'

/**
 * The reader's own numbers for one calendar release: the expectation and/or the printed value.
 *
 * A source's row is a statement about what that source published, and this product never rewrites
 * those. A reader typing a number is a different kind of fact — it is *their* note about a release
 * that may have no value at all — so it lives in its own file and every surface that shows it says
 * so. Keeping it apart also means the calendar still works when this file is missing or damaged.
 *
 * The key is the **value identity**, `countryCode|metricKey|periodKey`. It deliberately leaves out
 * the provider, the descriptor, the interface language and the scheduled date: the reader's note is
 * about "this period's CPI", so switching feed (0xrouter ↔ narwhal), switching descriptor, switching
 * language or a re-scheduled row must all still find it. `observationKey` carries provider and
 * locale, and the page's `eventKey` changes with every collection — neither can hold a note for long.
 *
 * The text is stored as the reader wrote it (only trimmed), never normalised: adding a `%` or
 * rounding digits would make the number on screen differ from the number they entered.
 */
export const macroCalendarValueOverridePolicy = Object.freeze({
  maximumOverrides: 5000,
  /** One segment of the value key: non-empty, no separator, bounded. */
  segmentMaxLength: 64,
  displayValueMaxLength: 32,
  /** Signs, decimals, digits, thousands separators and the magnitude suffixes a source may print. */
  allowedDisplayValue: /^[+\-.0-9 %KMB,]+$/,
  canonicalUtcPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
})

/** One side (expectation or printed value). Only the text: the store does not parse or scale it. */
export type MacroCalendarManualValue = Readonly<{ displayValue: string }>

export type MacroCalendarValueOverride = Readonly<{
  /** `countryCode|metricKey|periodKey` — the value identity, never a provider or a batch identity. */
  valueKey: string
  consensus?: MacroCalendarManualValue
  actual?: MacroCalendarManualValue
  updatedAt: string
}>

export type MacroCalendarValueOverrideStorage = {
  readAll: () => Promise<MacroCalendarValueOverride[]>
  writeAll: (overrides: MacroCalendarValueOverride[]) => Promise<void>
}

export type MacroCalendarValueOverrideWriteResult =
  | Readonly<{ state: 'saved'; override: MacroCalendarValueOverride }>
  /** Both sides blank: the override stops existing, which is what a clear means. */
  | Readonly<{ state: 'cleared' }>
  | Readonly<{ state: 'rejected' }>

export type MacroCalendarValueOverrideStore = {
  /** Every override, oldest write first. Loaded once and then cached. */
  list: () => Promise<readonly MacroCalendarValueOverride[]>
  /** The reader's numbers for one value identity, or `undefined` when they have not entered any. */
  get: (valueKey: string) => Promise<MacroCalendarValueOverride | undefined>
  /** Records what the reader submitted. A blank side means that side has no override any more. */
  set: (input: Readonly<{ valueKey: string; consensus?: string; actual?: string; updatedAt: string }>) => Promise<MacroCalendarValueOverrideWriteResult>
  /** Drops the whole override, letting the source's numbers show again. Idempotent. */
  clear: (valueKey: string) => Promise<boolean>
}

function isCanonicalUtcInstant(value: string): boolean {
  if (!macroCalendarValueOverridePolicy.canonicalUtcPattern.test(value)) return false
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value
}

/** `country|metric|period`: exactly three non-empty, separator-free, bounded segments. */
export function isCalendarValueKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parts = value.split('|')
  return parts.length === 3 && parts.every((part) => part.length > 0 &&
    part.length <= macroCalendarValueOverridePolicy.segmentMaxLength && part.trim() === part)
}

/** A display value the store will keep: trimmed, non-blank, bounded, and made of number characters. */
function readDisplayValue(value: unknown): MacroCalendarManualValue | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text === '' || text.length > macroCalendarValueOverridePolicy.displayValueMaxLength) return undefined
  return macroCalendarValueOverridePolicy.allowedDisplayValue.test(text) ? Object.freeze({ displayValue: text }) : undefined
}

/**
 * Reads one side of a submission.
 *
 * A blank string is absence ("this side has no override any more"); anything else must be a text the
 * store can vouch for. `undefined` means the submission is not acceptable, which is not the same as
 * "no override" — a value the reader did type must never be silently dropped.
 */
function readSubmittedSide(value: unknown): Readonly<{ ok: true; side?: MacroCalendarManualValue }> | Readonly<{ ok: false }> {
  if (value === undefined) return { ok: true }
  if (typeof value !== 'string') return { ok: false }
  if (value.trim() === '') return { ok: true }
  const side = readDisplayValue(value)
  return side === undefined ? { ok: false } : { ok: true, side }
}

function freeze(override: MacroCalendarValueOverride): MacroCalendarValueOverride {
  return Object.freeze({
    valueKey: override.valueKey,
    ...(override.consensus === undefined ? {} : { consensus: override.consensus }),
    ...(override.actual === undefined ? {} : { actual: override.actual }),
    updatedAt: override.updatedAt
  })
}

/** A row from disk is trusted only after it passes the same checks a submission does. */
function sanitize(value: unknown): MacroCalendarValueOverride | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  if (!isCalendarValueKey(record.valueKey)) return undefined
  if (typeof record.updatedAt !== 'string' || !isCanonicalUtcInstant(record.updatedAt)) return undefined
  const consensus = record.consensus === undefined ? undefined : readDisplayValue((record.consensus as Record<string, unknown>)?.displayValue)
  const actual = record.actual === undefined ? undefined : readDisplayValue((record.actual as Record<string, unknown>)?.displayValue)
  // A side that was present but unreadable makes the row suspect: keep neither it nor half a pair.
  if (record.consensus !== undefined && consensus === undefined) return undefined
  if (record.actual !== undefined && actual === undefined) return undefined
  if (consensus === undefined && actual === undefined) return undefined
  return freeze({ valueKey: record.valueKey, ...(consensus === undefined ? {} : { consensus }), ...(actual === undefined ? {} : { actual }), updatedAt: record.updatedAt })
}

export function createMacroCalendarValueOverrideStore(storage: MacroCalendarValueOverrideStorage): MacroCalendarValueOverrideStore {
  let cached: MacroCalendarValueOverride[] | undefined
  async function all(): Promise<MacroCalendarValueOverride[]> {
    if (cached === undefined) {
      const loaded = await storage.readAll()
      cached = loaded.flatMap((entry) => sanitize(entry) ?? [])
        .slice(-macroCalendarValueOverridePolicy.maximumOverrides)
    }
    return cached
  }
  return {
    async list() { return [...(await all())] },
    async get(valueKey) {
      const found = (await all()).find((entry) => entry.valueKey === valueKey)
      return found === undefined ? undefined : freeze(found)
    },
    async set(input) {
      if (!isCalendarValueKey(input.valueKey) || !isCanonicalUtcInstant(input.updatedAt)) return { state: 'rejected' }
      const consensus = readSubmittedSide(input.consensus)
      const actual = readSubmittedSide(input.actual)
      if (!consensus.ok || !actual.ok) return { state: 'rejected' }
      const current = [...(await all())]
      const index = current.findIndex((entry) => entry.valueKey === input.valueKey)
      if (consensus.side === undefined && actual.side === undefined) {
        // Nothing entered on either side: this is the same fact as clearing, so the row stops existing.
        if (index < 0) return { state: 'cleared' }
        current.splice(index, 1)
        await storage.writeAll([...current])
        // Only after the write landed: a failed write must not leave the in-memory view ahead of disk.
        cached = current
        return { state: 'cleared' }
      }
      const override = freeze({
        valueKey: input.valueKey,
        ...(consensus.side === undefined ? {} : { consensus: consensus.side }),
        ...(actual.side === undefined ? {} : { actual: actual.side }),
        updatedAt: input.updatedAt
      })
      if (index >= 0) current[index] = override
      else current.push(override)
      // The cap keeps the newest writes: an override the reader made today outranks one from a year ago.
      while (current.length > macroCalendarValueOverridePolicy.maximumOverrides) current.shift()
      await storage.writeAll([...current])
      cached = current
      return { state: 'saved', override }
    },
    async clear(valueKey) {
      const current = await all()
      const remaining = current.filter((entry) => entry.valueKey !== valueKey)
      if (remaining.length === current.length) return false
      await storage.writeAll([...remaining])
      cached = remaining
      return true
    }
  }
}

/** File-backed storage, the same shape as the release-time store next to it. */
export function createMacroCalendarValueOverrideJsonStorage(filePath: string): MacroCalendarValueOverrideStorage {
  return {
    async readAll() {
      const parsed = await readJsonFileRecovering(filePath)
      // The file is the `{ version, overrides }` wrapper the design fixed; a bare list is accepted too.
      const rows = Array.isArray(parsed)
        ? parsed
        : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { overrides?: unknown }).overrides)
          ? (parsed as { overrides: unknown[] }).overrides
          : [])
      return rows as MacroCalendarValueOverride[]
    },
    async writeAll(overrides) {
      await writeJsonFileAtomically(filePath, { version: 1, overrides })
    }
  }
}

/**
 * The synchronous view of the overrides that a calendar query reads.
 *
 * Queries are synchronous all the way to IPC, so they cannot await storage. Main keeps this in
 * memory instead: it is seeded from the store on first use and refreshed after every write. Only the
 * two sides and the instant are exposed, so a caller cannot accidentally persist from here.
 */
export type MacroCalendarValueOverrides = Readonly<{
  get: (valueKey: string) => Readonly<{ consensus?: MacroCalendarManualValue; actual?: MacroCalendarManualValue; updatedAt: string }> | undefined
  /** Re-reads the store. Returns false when the read failed, leaving the previous view in place. */
  refresh: () => Promise<boolean>
  /** Applies a write that already succeeded, so the next query sees it without a disk round trip. */
  apply: (override: MacroCalendarValueOverride) => void
  remove: (valueKey: string) => void
}>

export function createMacroCalendarValueOverrideCache(store: MacroCalendarValueOverrideStore): MacroCalendarValueOverrides {
  const view = new Map<string, Readonly<{ consensus?: MacroCalendarManualValue; actual?: MacroCalendarManualValue; updatedAt: string }>>()
  let seeded = false
  const viewOf = (override: MacroCalendarValueOverride) => Object.freeze({
    ...(override.consensus === undefined ? {} : { consensus: override.consensus }),
    ...(override.actual === undefined ? {} : { actual: override.actual }),
    updatedAt: override.updatedAt
  })
  return {
    get(valueKey) { return view.get(valueKey) },
    async refresh() {
      if (seeded) return true
      try {
        view.clear()
        for (const override of await store.list()) view.set(override.valueKey, viewOf(override))
        seeded = true
        return true
      } catch {
        return false
      }
    },
    apply(override) { seeded = true; view.set(override.valueKey, viewOf(override)) },
    remove(valueKey) { view.delete(valueKey) }
  }
}
