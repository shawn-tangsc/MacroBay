import { describe, expect, it, vi } from 'vitest'

import { optionsExpirySourceState } from '../../wiring/calendarReadings'
import { createMacroCalendarSqlite } from '../macro-calendar/macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macro-calendar/macroCalendarSchema'
import { readOptionsExpiryPageEntries } from '../macro-calendar/options-expiry/optionsExpiryPageRead'
import type { OptionsExpirySnapshot } from '../macro-calendar/options-expiry/optionsExpiryAggregator'
import { writeOptionsExpirySnapshots } from '../macro-calendar/options-expiry/optionsExpirySnapshotStore'
import { buildOptionSkewChainFixture } from './optionSkewChainFixture'
import type { DeribitChainSnapshot, DeribitOptionsClient } from './deribitOptionsClient'
import { createOptionSkewPointStore, readFetchFailureCode, type OptionSkewPointStore } from './optionSkewPointStore'
import { createOptionSkewRuntime } from './optionSkewRuntime'

/**
 * **链抓到了、偏斜算不出来，不等于「这一轮没采到」**（架构师 2026-11-25 的必修）。
 *
 * 一轮采集里两件事分开：`fetchChain` 抓没抓到链；`computeOptionSkew` 能不能从链里插出 25Δ 括号。
 * 到期规模只用链，所以在「抓到了、算不出来」这一轮里，它**已经写进表了**，卡片必须 `available`。
 * 拿偏斜的 `lastFailureCode` 判采集失败，读者看到的是「暂时读不到」——四态里最不该混的那一句。
 */

const NOW_MS = Date.parse('2026-11-25T14:40:00.000Z')
const DAY = '2026-12-25'
const observedAt = '2026-11-25T14:35:00.000Z'

function availableSnapshot(fixture: ReturnType<typeof buildOptionSkewChainFixture>, at: string): DeribitChainSnapshot {
  return {
    state: 'available', ...fixture,
    chains: [{ currency: 'BTC' as const, ...fixture }],
    missingCurrencies: ['ETH'] as const,
    observedAt: at
  }
}

/** 真 store（落到临时目录）：要验的正是「哪个字段被写了」。 */
function realStore(): OptionSkewPointStore {
  const directory = `/tmp/macrobay-option-skew-${Math.random().toString(36).slice(2)}`
  return createOptionSkewPointStore({ filePath: `${directory}/points.json` })
}

const snapshot = (overrides: Partial<OptionsExpirySnapshot> = {}): OptionsExpirySnapshot => Object.freeze({
  expiryDate: DAY, currency: 'BTC', observedAt,
  openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60,
  notionalUsd: 6_000_000, state: 'available', contracts: 4, ...overrides
})

function databaseWithTwoLegs() {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  writeOptionsExpirySnapshots(storage.database, [
    snapshot(),
    snapshot({ currency: 'ETH', openInterestTotal: 50, openInterestCalls: 10, openInterestPuts: 40, notionalUsd: 500_000 })
  ], 'deribit-options')
  return storage
}

describe('到期规模的「这一轮采没采到」只认链抓没抓到', () => {
  it('keeps the expiry row available with both legs when the chain was fetched but the skew could not be computed', async () => {
    const store = realStore()
    await store.load()
    // 只有 25 天的到期 → 插不出 30 天的 25Δ 括号：偏斜算不出来，但链是抓到的。
    const fixture = buildOptionSkewChainFixture({ expiriesInDays: [25], baseVols: [52] })
    const runtime = createOptionSkewRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() } as never,
      store,
      client: {
        fetchChain: async () => availableSnapshot(fixture, observedAt),
        probe: async () => ({ state: 'available' })
      } as DeribitOptionsClient,
      isEnabled: async () => true,
      now: () => new Date(NOW_MS).toISOString()
    })

    expect(await runtime.run(NOW_MS)).toEqual({ state: 'skipped', failureCode: 'no-bracketing-expiry' })
    const state = store.readState()
    // 偏斜那侧照旧有失败码；**链的失败码是空的**——这两个字段不能互换。
    expect(state.lastFailureCode).toBe('no-bracketing-expiry')
    expect(state.lastFetchFailureCode).toBeUndefined()

    // 取值走**线上那一个函数**（`optionSkewWiring` 也调它）：字段选错，这里先红。
    const fetchFailureCode = readFetchFailureCode(state)
    const storage = databaseWithTwoLegs()
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY], optionsExpirySourceState({
        enabled: true, fetchFailureCode
      }))
      expect(entry?.state).toBe('available')
      expect(entry?.btc?.notionalUsd).toBe(6_000_000)
      expect(entry?.eth?.notionalUsd).toBe(500_000)
      expect(entry?.totalNotionalUsd).toBe(6_500_000)

      /**
       * **换回偏斜那个失败码，这一格就变「暂时读不到」**——同一份夹具、同一张表。
       * 这条断言就是「两个字段不许互换」的判据：线上谁把它接回去，这里先红。
       */
      expect(readOptionsExpiryPageEntries(storage.database, [DAY], optionsExpirySourceState({
        enabled: true, fetchFailureCode: state.lastFailureCode
      }))[0]?.state).toBe('unreadable')
    } finally { storage.close() }
  })

  it('records the fetch failure when the chain really could not be fetched, and clears it on the next good round', async () => {
    const store = realStore()
    await store.load()
    const failing = createOptionSkewRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() } as never,
      store,
      client: {
        fetchChain: async () => ({ state: 'unavailable', failureCode: 'connection-unavailable' }),
        probe: async () => ({ state: 'unavailable', failureCode: 'connection-unavailable' })
      } as DeribitOptionsClient,
      isEnabled: async () => true,
      now: () => new Date(NOW_MS).toISOString()
    })
    expect(await failing.run(NOW_MS)).toEqual({ state: 'skipped', failureCode: 'connection-unavailable' })
    expect(store.readState().lastFetchFailureCode).toBe('connection-unavailable')

    // 下一轮抓到了：链的失败码清掉（哪怕偏斜还是算不出来）。
    const fixture = buildOptionSkewChainFixture({ expiriesInDays: [25], baseVols: [52] })
    const recovered = createOptionSkewRuntime({
      jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() } as never,
      store,
      client: {
        fetchChain: async () => availableSnapshot(fixture, '2026-11-25T15:35:00.000Z'),
        probe: async () => ({ state: 'available' })
      } as DeribitOptionsClient,
      isEnabled: async () => true,
      now: () => new Date(NOW_MS + 3_600_000).toISOString()
    })
    await recovered.run(NOW_MS + 3_600_000)
    if (store.readState().lastFetchFailureCode !== undefined) {
      // 内存实现里 clear 走持久化；读回来必须已经没有它。
      throw new Error(`链抓到了却还留着抓取失败码：${store.readState().lastFetchFailureCode}`)
    }
    expect(store.readState().lastFetchFailureCode).toBeUndefined()
  })
})
