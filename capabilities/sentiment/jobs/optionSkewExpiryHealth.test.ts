import { describe, expect, it, vi } from 'vitest'

import { createJsonFileStorage } from '@platform/storage/jsonFileStorage'

import { createMacroCalendarSqlite } from '@capabilities/event-watch'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'
import { readOptionsExpiryPageEntries } from '@capabilities/event-watch'
import type { OptionsExpirySnapshot, OptionsExpirySourceMonth } from '@capabilities/event-watch'
import { optionsExpirySnapshotPolicy } from '@capabilities/event-watch'
import { optionsExpirySourceState } from '@capabilities/event-watch'
import type { DeribitOptionInstrument, DeribitOptionQuote } from '@capabilities/sentiment'
import { writeOptionsExpirySnapshots, purgeOptionsExpirySnapshots, readLatestOptionsExpirySnapshots } from '@capabilities/event-watch'
import { writeOptionsExpiryRound } from '@capabilities/event-watch'
import { readOptionsExpiryMonthSchedule, writeOptionsExpiryMonthSchedule } from '@capabilities/event-watch'
import { buildOptionSkewChainFixture, type DeribitChainSnapshot, type DeribitOptionsClient } from '@capabilities/sentiment'
import { createOptionSkewPointStore, EMPTY_OPTION_SKEW_STORE, readFetchFailureCode, type OptionSkewPointStore } from '@capabilities/sentiment'
import { createOptionSkewRuntime } from '@capabilities/sentiment'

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
  return createOptionSkewPointStore({
    storage: createJsonFileStorage(`${directory}/points.json`, EMPTY_OPTION_SKEW_STORE)
  })
}

const snapshot = (overrides: Partial<OptionsExpirySnapshot> = {}): OptionsExpirySnapshot => Object.freeze({
  expiryDate: DAY, currency: 'BTC', observedAt,
  openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60,
  notionalUsd: 6_000_000, state: 'available', contracts: 4, ...overrides
})

function databaseWithTwoLegs() {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  // 旧表照写（回滚桥仍在），但**读口在本笔之后只读新表**（R46 §9）：两腿要落到 days/rounds，
  // 否则「链抓到了、偏斜算不出来」这一轮会读成 `not-collected`——那是「源没接」的错话。
  writeOptionsExpirySnapshots(storage.database, [
    snapshot(),
    snapshot({ currency: 'ETH', openInterestTotal: 50, openInterestCalls: 10, openInterestPuts: 40, notionalUsd: 500_000 })
  ], 'deribit-options')
  const periodRows = [
    {
      expiryDate: DAY, currency: 'BTC' as const, settlementPeriod: 'month', expiryAt: `${DAY}T08:00:00.000Z`,
      observedAt, notionalUsd: 6_000_000, openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60,
      state: 'available' as const, contracts: 4
    },
    {
      expiryDate: DAY, currency: 'ETH' as const, settlementPeriod: 'month', expiryAt: `${DAY}T08:00:00.000Z`,
      observedAt, notionalUsd: 500_000, openInterestTotal: 50, openInterestCalls: 10, openInterestPuts: 40,
      state: 'available' as const, contracts: 4
    }
  ]
  writeOptionsExpiryRound(storage.database, periodRows, {
    observedAt, totalNotionalUsd: 6_500_000, state: 'available', scopeRowCount: periodRows.length
  }, 'deribit-options')
  return storage
}

describe('到期规模的「这一轮采没采到」只认链抓没抓到', () => {
  it('keeps the expiry row available with both legs when the chain was fetched but the skew could not be computed', async () => {
    const store = realStore()
    await store.load()
    // 只有 25 天的到期 → 插不出 30 天的 25Δ 括号：偏斜算不出来，但链是抓到的。
    const fixture = buildOptionSkewChainFixture({ expiriesInDays: [25], baseVols: [52] })
    const runtime = createOptionSkewRuntime({
      productId: 'market-intelligence',
      jobId: 'market-intelligence.collect-option-skew',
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
    // 读口按「当前时刻」判这个到期日是否尚未过去（已过去的照自己那一轮出数，不按失败码盖成
    // 暂时读不到）。这里要验的是「尚未过去」这一格，所以把时钟钉在用例的逻辑时刻，不拿真实
    // 日期碰运气——DAY 一过期这条用例就会假红。
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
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
    } finally {
      vi.useRealTimers()
      storage.close()
    }
  })

  it('records the fetch failure when the chain really could not be fetched, and clears it on the next good round', async () => {
    const store = realStore()
    await store.load()
    const failing = createOptionSkewRuntime({
      productId: 'market-intelligence',
      jobId: 'market-intelligence.collect-option-skew',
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
      productId: 'market-intelligence',
      jobId: 'market-intelligence.collect-option-skew',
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

/**
 * **一轮采集跑完，表里该有一行**（R46 写侧 2026-11-26 的数据缺口：真机 12 轮 `completed`、表 0 行）。
 *
 * 这条断的是**整条写入链**：运行时 → 真 store → 真表（内存库 + 真迁移），不是假 sink。
 * 写入口被摘掉、或聚合被改成「只记日志不落库」时这里立刻红；它绿的时候，日志里那行
 * `aggregated=1 written=1` 就是可对照的现场——「算出来但没写」与「根本没算出来」由此分开。
 */
const MONTHLY_EXPIRY_MS = Date.parse(`${DAY}T08:00:00.000Z`)

function monthlyChain(expiryMs: number = MONTHLY_EXPIRY_MS): Readonly<{ instruments: DeribitOptionInstrument[]; quotes: DeribitOptionQuote[] }> {
  const contracts = [
    { instrumentName: `BTC-${DAY}-60000-C`, expiryMs, strike: 60_000, optionType: 'call' as const, contractSize: 1, settlementPeriod: 'month' },
    { instrumentName: `BTC-${DAY}-60000-P`, expiryMs, strike: 60_000, optionType: 'put' as const, contractSize: 1, settlementPeriod: 'month' }
  ]
  const quotes = contracts.map((contract) => ({
    instrumentName: contract.instrumentName, markIv: 50, bidPrice: 0.01, askPrice: 100,
    openInterest: 10, underlyingPrice: 60_000
  }))
  return { instruments: contracts, quotes }
}

function runtimeWith(input: {
  store: OptionSkewPointStore
  snapshot: DeribitChainSnapshot
  logs: string[]
  expirySnapshots?: Readonly<{ write: (rows: readonly OptionsExpirySnapshot[]) => number; writeMonths: (months: readonly OptionsExpirySourceMonth[], observedAt: string) => number; purge: (today: string) => number }>
}) {
  return createOptionSkewRuntime({
      productId: 'market-intelligence',
      jobId: 'market-intelligence.collect-option-skew',
    jobRuntime: { registerHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn() } as never,
    store: input.store,
    client: {
      fetchChain: async () => input.snapshot,
      probe: async () => ({ state: 'available' })
    } as DeribitOptionsClient,
    isEnabled: async () => true,
    now: () => new Date(NOW_MS).toISOString(),
    log: (entry) => input.logs.push(`${entry.level}: ${entry.message}`),
    ...(input.expirySnapshots === undefined ? {} : { expirySnapshots: input.expirySnapshots })
  })
}

describe('到期规模：一轮采集跑完，表里该有一行', () => {
  it('lands the monthly row through the real store, and says how many rows it wrote', async () => {
    const store = realStore()
    await store.load()
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    const logs: string[] = []
    try {
      const runtime = runtimeWith({
        store,
        // 偏斜那一侧用可插值的链（算得出 25Δ）；到期那一侧是真实月度合约——同一轮，两条链互不连累。
        snapshot: {
          state: 'available', ...buildOptionSkewChainFixture(),
          chains: [{ currency: 'BTC' as const, ...monthlyChain() }],
          missingCurrencies: ['ETH'] as const,
          observedAt
        },
        logs,
        expirySnapshots: {
          write: (rows) => writeOptionsExpirySnapshots(storage.database, rows, optionsExpirySnapshotPolicy.sourceId),
          writeMonths: (months, observedAt) => writeOptionsExpiryMonthSchedule(storage.database, months, observedAt, optionsExpirySnapshotPolicy.sourceId),
          purge: (today) => purgeOptionsExpirySnapshots(storage.database, today)
        }
      })

      expect(await runtime.run(NOW_MS)).toEqual({ state: 'recorded', day: '2026-11-25', riskReversal: expect.any(Number) })

      const [row] = readLatestOptionsExpirySnapshots(storage.database, [DAY])
      expect(row).toMatchObject({
        expiryDate: DAY, currency: 'BTC', state: 'available',
        openInterestTotal: 20, openInterestCalls: 10, openInterestPuts: 10, notionalUsd: 1_200_000
      })
      // 同一轮的日志必须自己说清「聚合几行、写进去几行」——不然「没写」只能靠猜。
      expect(logs.some((line) => line.includes('aggregated=1 written=1'))).toBe(true)
    } finally { storage.close() }
  })

  it('names the failed stage and the reason when the write throws, and keeps the skew round', async () => {
    const store = realStore()
    await store.load()
    const logs: string[] = []
    const fixture = buildOptionSkewChainFixture()
    const runtime = runtimeWith({
      store,
      // 偏斜用可插值的那条链（算得出 25Δ），到期用真实月度合约：两条链共用一轮，互不连累。
      snapshot: {
        state: 'available', ...fixture,
        chains: [{ currency: 'BTC' as const, ...monthlyChain() }],
        missingCurrencies: ['ETH'] as const,
        observedAt
      },
      logs,
      expirySnapshots: {
        write: () => { throw new Error('database is locked') },
        writeMonths: () => 0,
        purge: () => 0
      }
    })

    expect(await runtime.run(NOW_MS)).toMatchObject({ state: 'recorded' })
    expect(logs.some((line) => line.includes('Options expiry snapshot write failed: database is locked'))).toBe(true)
  })

  it('says it skipped when the assembly wired no database, instead of staying silent', async () => {
    const store = realStore()
    await store.load()
    const logs: string[] = []
    const runtime = runtimeWith({ store, snapshot: { state: 'available', ...monthlyChain(), chains: [], missingCurrencies: [], observedAt }, logs })

    await runtime.run(NOW_MS)
    expect(logs.some((line) => line.includes('no database wired'))).toBe(true)
  })

  it('reports the expiry database unavailable instead of calling the round a silent success', async () => {
    const store = realStore()
    await store.load()
    const logs: string[] = []
    const runtime = runtimeWith({
      store,
      snapshot: {
        state: 'available', ...buildOptionSkewChainFixture(),
        chains: [{ currency: 'BTC' as const, ...monthlyChain() }],
        missingCurrencies: ['ETH'] as const,
        observedAt
      },
      logs,
      expirySnapshots: {
        write: () => 0,
        writeMonths: () => { throw new Error('calendar-database-unavailable') },
        purge: () => 0
      }
    })

    const result = await runtime.run(NOW_MS)
    expect(result).toMatchObject({
      state: 'recorded',
      expirySnapshots: { state: 'unavailable', failureCode: 'calendar-database-unavailable' }
    })
    expect(logs.some((line) => line.includes('Options expiry snapshots unavailable: calendar-database-unavailable'))).toBe(true)
  })
})

describe('源优先、规则兜底：采集这一轮记什么', () => {
  it('stores the source’s monthly instant and reports exactly one difference line with both ends', async () => {
    const store = realStore()
    await store.load()
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    const logs: string[] = []
    try {
      // 源把 2026-12 的月度到期报成 07:30Z；规则是 08:00Z。
      const runtime = runtimeWith({
        store,
        snapshot: {
          state: 'available', ...buildOptionSkewChainFixture(),
          chains: [{ currency: 'BTC' as const, ...monthlyChain(MONTHLY_EXPIRY_MS - 30 * 60 * 1_000) }],
          missingCurrencies: ['ETH'] as const,
          observedAt
        },
        logs,
        expirySnapshots: {
          write: (rows) => writeOptionsExpirySnapshots(storage.database, rows, optionsExpirySnapshotPolicy.sourceId),
          writeMonths: (months, at) => writeOptionsExpiryMonthSchedule(storage.database, months, at, optionsExpirySnapshotPolicy.sourceId),
          purge: (today) => purgeOptionsExpirySnapshots(storage.database, today)
        }
      })

      await runtime.run(NOW_MS)

      // 源给了就以源为准：日程表里存的是 07:30Z，不是规则值。
      expect(readOptionsExpiryMonthSchedule(storage.database)).toEqual([
        { month: '2026-12', expiryDate: DAY, scheduledAt: `${DAY}T07:30:00.000Z` }
      ])
      // 不一致只报一条，两端值都在——这是「只报不删」的可见面。
      const lines = logs.filter((line) => line.includes('options-expiry.schedule-difference'))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(`${DAY}T08:00:00.000Z`)
      expect(lines[0]).toContain(`${DAY}T07:30:00.000Z`)
    } finally { storage.close() }
  })
})
