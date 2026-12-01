import { describe, expect, it, vi } from 'vitest'

import type { ModuleSignal } from '../../../contracts/moduleSignal'
import { createEtfCurrentStateRefreshService } from './etfCurrentStateRefreshService'
import { createEtfCurrentStateStore, createInMemoryEtfCurrentStateStorage } from '../store/etfCurrentStateStore'
import { buildEtfCurrentStateWindow, etfWindowRevision } from './etfCurrentStateWindow'

const resolvedSource = async () => ({ kind: 'resolved' as const, sourceId: 'cryptoetf-etf-flows' })

describe('ETF current-state refresh service', () => {
  it('makes zero network requests and zero writes when the source is disabled or has no credential', async () => {
    for (const gate of [
      { enabled: false, credential: true },
      { enabled: true, credential: false }
    ]) {
      const requestWindow = vi.fn()
      const replace = vi.fn()
      const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
        isEnabled: async () => gate.enabled,
        hasCredential: async () => gate.credential,
        requestWindow,
        store: { replace },
        now: () => '2026-09-01T12:00:00.000Z'
      })

      await expect(service.refresh()).resolves.toEqual({ state: 'unavailable' })
      expect(requestWindow).not.toHaveBeenCalled()
      expect(replace).not.toHaveBeenCalled()
    }
  })

  it('atomically writes an authorized common UTC window while excluding the current UTC day', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const requestWindow = vi.fn(async () => ({
      state: 'available' as const,
      btc: rows('BTC'),
      eth: rows('ETH')
    }))
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow,
      store,
      now: () => '2026-09-01T12:00:00.000Z'
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(store.readAvailable({ asOf: '2026-09-01T12:00:00.000Z' })).resolves.toMatchObject({
      state: 'available',
      window: {
        windowEnd: '2026-08-31',
        btc: expect.not.arrayContaining([expect.objectContaining({ tradingDate: '2026-09-01' })]),
        eth: expect.not.arrayContaining([expect.objectContaining({ tradingDate: '2026-09-01' })])
      }
    })
  })

  it('writes when the fact falls back to the standby, whose id the window contract spells differently', async () => {
    // 主源关掉、只剩 0xRouter 时，解析器给出的是**注册表 id**；窗口契约认的是窗口 id。
    // 两者没对上时整轮静默不写（2026-11-17 的「备源接进来就再没进过数」），所以这一条钉的是映射。
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    // 开关、凭据、取窗口都按**注册表 id**问（profile 与客户端都按它存）；窗口 id 只进窗口。
    const asked: string[] = []
    const service = createEtfCurrentStateRefreshService({
      resolveFactSource: async () => ({ kind: 'resolved' as const, sourceId: '0xrouter-aggregate-provider' }),
      isEnabled: async (sourceId) => { asked.push(`enabled:${sourceId}`); return true },
      hasCredential: async (sourceId) => { asked.push(`credential:${sourceId}`); return true },
      requestWindow: async (sourceId) => {
        asked.push(`window:${sourceId}`)
        return {
          state: 'available' as const,
          btc: rows('BTC').map((row) => ({ ...row, source: '0xrouter' })),
          eth: rows('ETH').map((row) => ({ ...row, source: '0xrouter' }))
        }
      },
      store,
      now: () => '2026-09-01T12:00:00.000Z'
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    expect(asked).toEqual([
      'enabled:0xrouter-aggregate-provider',
      'credential:0xrouter-aggregate-provider',
      'window:0xrouter-aggregate-provider'
    ])
    await expect(store.readAvailable({ asOf: '2026-09-01T12:00:00.000Z' })).resolves.toMatchObject({
      state: 'available',
      verifiedAt: '2026-09-01T12:00:00.000Z'
    })
  })

  it('records when each trading day first landed, and keeps that time while the refresh time moves', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const daysOf = (extra: string | undefined) => ['2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21', ...(extra ? [extra] : [])]
    const rowsFor = (asset: 'BTC' | 'ETH', days: readonly string[]) => days.map((tradingDate, index) => ({
      asset, date: Date.parse(`${tradingDate}T00:00:00.000Z`), change: index + 1,
      changeUsd: asset === 'BTC' ? index + 1 : -(index + 1)
    }))
    const round = (fetchedAt: string, days: readonly string[]) => createEtfCurrentStateRefreshService({
      resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: rowsFor('BTC', days), eth: rowsFor('ETH', days) }),
      store,
      now: () => fetchedAt
    })

    await expect(round('2026-08-26T12:00:00.000Z', daysOf(undefined)).refresh()).resolves.toEqual({ state: 'updated' })
    await expect(round('2026-08-28T12:00:00.000Z', daysOf('2026-08-24')).refresh()).resolves.toEqual({ state: 'updated' })

    const read = await store.read()
    const byDate = new Map(read!.snapshot!.window.btc.map((flow) => [flow.tradingDate, flow]))
    // 老日子保留第一次进库的时刻（不是这一轮的 fetchedAt），新来的那天才记成这一轮。
    expect(byDate.get('2026-08-17')!.firstSeenAt).toBe('2026-08-26T12:00:00.000Z')
    expect(byDate.get('2026-08-21')!.firstSeenAt).toBe('2026-08-26T12:00:00.000Z')
    expect(byDate.get('2026-08-24')!.firstSeenAt).toBe('2026-08-28T12:00:00.000Z')
    expect(byDate.get('2026-08-17')!.fetchedAt).toBe('2026-08-28T12:00:00.000Z')
  })

  it('leaves the landing time unknown for rows that were already there before the field existed', async () => {
    const days = ['2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21']
    const flows = (asset: 'BTC' | 'ETH') => days.map((tradingDate, index) => ({
      asset, tradingDate, netFlowUsd: index + 1,
      observedAt: `${tradingDate}T00:00:00.000Z`, fetchedAt: '2026-08-26T12:00:00.000Z', source: 'cryptoetf-etf-flows'
    }))
    const built = buildEtfCurrentStateWindow({
      asOf: '2026-08-26T12:00:00.000Z', completeThrough: '2026-08-21', completeDates: days,
      btc: flows('BTC') as never, eth: flows('ETH') as never
    })
    if (built.state !== 'available') throw new Error('expected a valid seed window')
    // 真实落库的窗口一定带 revision（第一轮刷新就会补上）；没有它 `replace` 的换版闸门过不去。
    const seededWindow = Object.freeze({
      ...built.window,
      revision: etfWindowRevision([...built.window.btc, ...built.window.eth])
    })
    const store = createEtfCurrentStateStore({
      storage: createInMemoryEtfCurrentStateStorage({
        schemaVersion: 2,
        snapshot: { window: seededWindow, verifiedAt: '2026-08-26T12:00:00.000Z' },
        health: { lastAttemptAt: '2026-08-26T12:00:00.000Z', lastSuccessAt: '2026-08-26T12:00:00.000Z', snapshotReplaceCount: 1, snapshotNoWriteCount: 0, rejectionCount: 0 }
      })
    })
    const raw = (asset: 'BTC' | 'ETH') => days.map((tradingDate, index) => ({
      asset, date: Date.parse(`${tradingDate}T00:00:00.000Z`), change: index + 1,
      changeUsd: index + 1, source: 'cryptoetf-etf-flows'
    }))
    const service = createEtfCurrentStateRefreshService({
      resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: raw('BTC'), eth: raw('ETH') }),
      store,
      now: () => '2026-08-28T12:00:00.000Z'
    })
    // 先钉住这一轮真的走到了写库（否则「没写」也会显得像通过）。
    await expect(service.refresh()).resolves.toEqual({ state: 'unchanged' })

    const read = await store.read()
    // 升级前的行没有这一列 —— 写「不知道」，不拿这一轮的时间冒充。
    expect(read!.snapshot!.window.btc.every((flow) => flow.firstSeenAt === undefined)).toBe(true)
  })

  it('hands off a new trading day once, and nothing on the next identical refresh', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const notices: unknown[] = []
    const flowRows = (asset: 'BTC' | 'ETH', days: readonly string[], source = 'cryptoetf-etf-flows') =>
      days.map((tradingDate, index) => ({
        asset, date: Date.parse(`${tradingDate}T00:00:00.000Z`), change: index + 1,
        changeUsd: asset === 'BTC' ? index + 1 : -(index + 1), source
      }))
    const round = (fetchedAt: string, days: readonly string[]) => createEtfCurrentStateRefreshService({
      resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: flowRows('BTC', days), eth: flowRows('ETH', days) }),
      store,
      now: () => fetchedAt,
      handOffUpdates: async (updates) => { notices.push(...updates) }
    })
    const five = ['2026-08-26', '2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30']

    // 首轮建档：本地没有上一份窗口，一条都不许弹（一次最多 30 个交易日 × 2 资产）。
    await round('2026-09-02T12:00:00.000Z', five).refresh()
    expect(notices).toEqual([])

    // 新来一天：BTC 与 ETH 各一条 arrived。
    await round('2026-09-03T12:00:00.000Z', [...five, '2026-09-01']).refresh()
    expect(notices).toEqual([
      { kind: 'arrived', asset: 'BTC', tradingDate: '2026-09-01', netFlowUsd: 6, occurredAt: '2026-09-03T12:00:00.000Z' },
      { kind: 'arrived', asset: 'ETH', tradingDate: '2026-09-01', netFlowUsd: -6, occurredAt: '2026-09-03T12:00:00.000Z' }
    ])

    // 同一份数据再刷一轮：不再弹。
    notices.length = 0
    await round('2026-09-03T18:00:00.000Z', [...five, '2026-09-01']).refresh()
    expect(notices).toEqual([])
  })

  it('stays silent when only the source changes and every number stays the same', async () => {
    // 产品点名的反例：主备源切换那一轮 `replace` 也会返回 updated，但读者看到的数一个没变。
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const notices: unknown[] = []
    const days = ['2026-08-26', '2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30']
    const flowRows = (source: string) => (asset: 'BTC' | 'ETH') => days.map((tradingDate, index) => ({
      asset, date: Date.parse(`${tradingDate}T00:00:00.000Z`), change: index + 1,
      changeUsd: index + 1, source
    }))
    const round = (fetchedAt: string, source: string) => createEtfCurrentStateRefreshService({
      resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: flowRows(source)('BTC'), eth: flowRows(source)('ETH') }),
      store,
      now: () => fetchedAt,
      handOffUpdates: async (updates) => { notices.push(...updates) }
    })

    await round('2026-09-02T12:00:00.000Z', 'cryptoetf-etf-flows').refresh()
    notices.length = 0
    const verdict = await round('2026-09-02T18:00:00.000Z', '0xrouter').refresh()
    expect(verdict).toEqual({ state: 'updated' })
    expect(notices).toEqual([])
  })

  it('reports a settled day that changed, with the value the reader had already seen', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const notices: unknown[] = []
    const days = ['2026-08-26', '2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30']
    const flowRows = (offset: number) => (asset: 'BTC' | 'ETH') => days.map((tradingDate, index) => ({
      asset, date: Date.parse(`${tradingDate}T00:00:00.000Z`), change: index + 1,
      changeUsd: index === 4 ? offset : index + 1, source: 'cryptoetf-etf-flows'
    }))
    const round = (fetchedAt: string, offset: number) => createEtfCurrentStateRefreshService({
      resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: flowRows(offset)('BTC'), eth: flowRows(offset)('ETH') }),
      store,
      now: () => fetchedAt,
      handOffUpdates: async (updates) => { notices.push(...updates) }
    })

    await round('2026-09-04T12:00:00.000Z', 5).refresh()
    notices.length = 0
    // 两次读取时这一天都已过结算窗口、值仍然不同 → 改数，必须带上旧值。
    await round('2026-09-04T20:00:00.000Z', 9).refresh()
    expect(notices).toEqual([
      { kind: 'revised', asset: 'BTC', tradingDate: '2026-08-30', netFlowUsd: 9, previousUsd: 5, occurredAt: '2026-09-04T20:00:00.000Z' },
      { kind: 'revised', asset: 'ETH', tradingDate: '2026-08-30', netFlowUsd: 9, previousUsd: 5, occurredAt: '2026-09-04T20:00:00.000Z' }
    ])
  })

  it('stays silent when an older window comes back fuller: that is backfill, not new data', async () => {
    // 2026-11-19 早上的现场：某一轮只剩主源那 20 来天（窗口 22 行），下一轮备源补回来变 30 行，
    // 于是 10-08..10-19 这些**旧日子**重新出现，被当成「新数据」刷了一屏。用户原话：
    // 「那么多天前的，难道也变化了？我要变化的才发」。
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const notices: unknown[] = []
    const days = ['2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24']
    const fuller = ['2026-10-08', '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-16', ...days]
    // 值按日期定（不按下标）：两份清单里重叠的那几天必须同值，否则测的就变成「改数」了。
    const flowRows = (list: readonly string[]) => (asset: 'BTC' | 'ETH') => list.map((tradingDate) => ({
      asset, date: Date.parse(`${tradingDate}T00:00:00.000Z`), change: Number(tradingDate.slice(-2)),
      changeUsd: Number(tradingDate.slice(-2)), source: '0xrouter'
    }))
    const round = (fetchedAt: string, list: readonly string[]) => createEtfCurrentStateRefreshService({
      resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: flowRows(list)('BTC'), eth: flowRows(list)('ETH') }),
      store,
      now: () => fetchedAt,
      handOffUpdates: async (updates) => { notices.push(...updates) }
    })

    await round('2026-10-27T12:00:00.000Z', days).refresh()
    notices.length = 0
    // 窗口从 5 天涨到 10 天，但最新交易日还是 10-24：一条都不许弹。
    await round('2026-10-27T18:00:00.000Z', fuller).refresh()
    expect(notices).toEqual([])
  })

  it('refuses to replace primary days with standby numbers when the primary missed its round', async () => {
    // 2026-11-19 的真现场：主源某一轮没读到、只剩备源，窗口里 20 多天的数整份换成备源那一套；
    // 下一轮主源回来又换回去。读者看到的是一排数字来回跳，通知里是「从 2.8 亿改为 4770 万」。
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const notices: unknown[] = []
    const days = ['2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24']
    const flowRows = (source: string, scale: number) => (asset: 'BTC' | 'ETH') => days.map((tradingDate) => ({
      asset, date: Date.parse(`${tradingDate}T00:00:00.000Z`), change: 1,
      changeUsd: Number(tradingDate.slice(-2)) * scale, source
    }))
    const round = (fetchedAt: string, source: string, scale: number, resolved = 'cryptoetf-etf-flows') => createEtfCurrentStateRefreshService({
      resolveFactSource: async () => ({ kind: 'resolved' as const, sourceId: resolved }),
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: flowRows(source, scale)('BTC'), eth: flowRows(source, scale)('ETH') }),
      store,
      now: () => fetchedAt,
      handOffUpdates: async (updates) => { notices.push(...updates) }
    })

    await round('2026-11-18T12:00:00.000Z', 'cryptoetf-etf-flows', 1).refresh()
    notices.length = 0
    // 主源没读到：同一天落成备源的数（值差 10 倍）——整轮别写。
    await expect(round('2026-11-18T18:00:00.000Z', '0xrouter', 10).refresh()).resolves.toEqual({ state: 'unavailable' })
    expect(notices).toEqual([])

    // 读者自己把主源关了、解析出来的就是备源：那不是「主源漏了一轮」，照常写。
    await expect(round('2026-11-19T06:00:00.000Z', '0xrouter', 10, '0xrouter-aggregate-provider').refresh())
      .resolves.toEqual({ state: 'updated' })
  })

  it('stops when the fact has no source, and refuses on a conflict', async () => {
    const requestWindow = vi.fn()
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const base = {
      isEnabled: async () => true, hasCredential: async () => true,
      requestWindow, store, now: () => '2026-09-01T12:00:00.000Z'
    }

    const none = createEtfCurrentStateRefreshService({ ...base, resolveFactSource: async () => ({ kind: 'none' as const }) })
    await expect(none.refresh()).resolves.toEqual({ state: 'unavailable' })

    const conflict = createEtfCurrentStateRefreshService({ ...base, resolveFactSource: async () => ({ kind: 'conflict' as const, sourceIds: ['a', 'b'] }) })
    await expect(conflict.refresh()).resolves.toEqual({ state: 'unavailable', reason: 'fact.source-conflict' })

    expect(requestWindow).not.toHaveBeenCalled()
  })

  it('merges a partial answer across a source switch, because every row carries its own source', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const btcRows = rows('BTC')
    const ethRows = rows('ETH')
    const tradingDate = (row: { date: number }) => new Date(row.date).toISOString().slice(0, 10)
    const legacyFlow = (asset: 'BTC' | 'ETH', row: { date: number; changeUsd: number }) => ({
      asset, tradingDate: tradingDate(row), netFlowUsd: row.changeUsd,
      observedAt: '2026-09-01T00:00:00.000Z', fetchedAt: '2026-09-01T00:00:00.000Z', source: '0xrouter' as const
    })
    const built = buildEtfCurrentStateWindow({
      asOf: '2026-09-01T00:00:00.000Z',
      completeThrough: tradingDate(btcRows.at(-1)!),
      completeDates: btcRows.map(tradingDate),
      btc: btcRows.map((row) => legacyFlow('BTC', row)),
      eth: ethRows.map((row) => legacyFlow('ETH', row))
    })
    if (built.state !== 'available') throw new Error('test window must be available')
    const legacy = { ...built.window, revision: { providerCurrentStateId: 'legacy-1' } }
    await store.replace({ window: legacy, verifiedAt: '2026-09-01T00:00:00.000Z' })

    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true, hasCredential: async () => true,
      // 只有一支回来了：窗口契约从 2026-11-17 起允许行级来源，所以这一支照常并进旧窗口，
      // 旧行保留 0xrouter 的标、新行写本轮解析出来的源。
      requestWindow: async () => ({ state: 'partial' as const, btc: rows('BTC') }),
      store, now: () => '2026-09-02T12:00:00.000Z'
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    const stored = (await store.read())?.snapshot?.window
    expect(stored).toBeDefined()
    const sources = new Set([...(stored?.btc ?? []), ...(stored?.eth ?? [])].map((row) => row.source))
    // 旧窗口的行仍是旧源，新并进来的行是本轮解析出来的源——两种来源并存，窗口归属看主源。
    expect(sources.has('0xrouter')).toBe(true)
    expect([...sources].some((source) => source !== '0xrouter')).toBe(true)
  })

  // 定稿后仍变的交易日：写一行计数（不是静默），这是「30 小时余量够不够」的唯一数据来源。
  it('counts a settled day that a later refresh changed, through the real store', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      const first = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
        isEnabled: async () => true, hasCredential: async () => true,
        requestWindow: async () => ({ state: 'available' as const, btc: rows('BTC'), eth: rows('ETH') }),
        store, now: () => '2026-09-02T12:00:00.000Z'
      })
      await expect(first.refresh()).resolves.toEqual({ state: 'updated' })

      // 同一天（08-31）的读数在下一轮被改写：这一天早已静置满 30 小时。
      const revised = rows('BTC').map((row) => row.date === Date.parse('2026-08-31T00:00:00.000Z') ? { ...row, changeUsd: -999 } : row)
      const second = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
        isEnabled: async () => true, hasCredential: async () => true,
        requestWindow: async () => ({ state: 'available' as const, btc: revised, eth: rows('ETH') }),
        store, now: () => '2026-09-02T13:00:00.000Z'
      })
      await expect(second.refresh()).resolves.toEqual({ state: 'updated' })

      const revision = log.mock.calls
        .map(([line]) => (typeof line === 'string' ? JSON.parse(line) as Record<string, unknown> : {}))
        .find((line) => line.marker === 'MI_ETF_SETTLED_REVISION')
      expect(revision).toMatchObject({ asset: 'btc', tradingDate: '2026-08-31', currentUsd: -999 })
    } finally {
      log.mockRestore()
    }
  })

  // 反例（架构师判据一）：上次读到它时还没定稿——补报完成不是「判后又变」，不许计数。
  it('does not count a revision that only completes the reporting inside the window', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      const first = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
        isEnabled: async () => true, hasCredential: async () => true,
        requestWindow: async () => ({ state: 'available' as const, btc: rows('BTC'), eth: rows('ETH') }),
        store, now: () => '2026-09-02T05:00:00.000Z'
      })
      await expect(first.refresh()).resolves.toEqual({ state: 'updated' })

      // 09-01 在 09-02T05:00Z 才满 29 小时；下一轮 06:30Z 它刚满窗口，这次变大是补报收尾。
      const late = rows('BTC').map((row) => row.date === Date.parse('2026-09-01T00:00:00.000Z') ? { ...row, changeUsd: -777 } : row)
      const second = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
        isEnabled: async () => true, hasCredential: async () => true,
        requestWindow: async () => ({ state: 'available' as const, btc: late, eth: rows('ETH') }),
        store, now: () => '2026-09-02T06:30:00.000Z'
      })
      await expect(second.refresh()).resolves.toEqual({ state: 'updated' })

      expect(log.mock.calls.map(([line]) => line).filter((line) => typeof line === 'string' && line.includes('MI_ETF_SETTLED_REVISION'))).toEqual([])
    } finally {
      log.mockRestore()
    }
  })

  it('fails closed without a write when fewer than five common complete UTC dates remain', async () => {
    const replace = vi.fn()
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: rows('BTC').slice(0, 4), eth: rows('ETH').slice(0, 4) }),
      store: { replace },
      now: () => '2026-09-01T12:00:00.000Z'
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'unavailable' })
    expect(replace).not.toHaveBeenCalled()
  })

  // The ETF leg's trigger point: the rule is asked only after this source actually wrote new
  // flows, and the answer goes out through the platform. A quiet window, a failed write or an
  // incomplete window must not ring.
  it("hands the rule's own signals to the outlet after a write, one per flowing asset", async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    // 入参就是运行时真的交出去的那一类：写成无参 mock 会让 `calls[0][0]` 在类型上不存在。
    const handOffSignals = vi.fn<(signals: readonly ModuleSignal[]) => Promise<void>>(async () => undefined)
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({ state: 'available' as const, btc: outflowRows('BTC'), eth: outflowRows('ETH', [3, 4, 5]) }),
      store,
      now: () => '2026-09-01T12:00:00.000Z',
      handOffSignals
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    expect(handOffSignals).toHaveBeenCalledTimes(1)
    const handed = handOffSignals.mock.calls[0]![0]
    // Only the asset whose three days really cleared the threshold; a quiet asset says nothing.
    expect(handed).toHaveLength(1)
    expect(handed[0]).toMatchObject({ moduleId: 'etf-flows', ruleId: 'etf-flow-anomaly', asset: 'btc', readiness: 'available' })
  })

  // The outlet's own switch is not this layer's business: this must stay green whether production
  // opens or closes notifications, otherwise a switch flip would look like a broken refresh.
  it('still hands out nothing when neither asset has anything to say, even though the write succeeds', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const handOffSignals = vi.fn()
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      // 23 天都很平静：窗口成立、基线够深，但倍数不到门槛——安静的一天不是「发了 0 条」。
      requestWindow: async () => ({ state: 'available' as const, btc: outflowRows('BTC', [3, 4, 5]), eth: outflowRows('ETH', [3, 4, 5]) }),
      store,
      now: () => '2026-09-01T12:00:00.000Z',
      handOffSignals
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    expect(handOffSignals).not.toHaveBeenCalled()
  })

  it('fails closed without a write for a future or non-common asset date', async () => {
    const replace = vi.fn()
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({
        state: 'available' as const,
        btc: rows('BTC'),
        eth: [...rows('ETH').slice(0, -1), { ...rows('ETH').at(-1)!, date: Date.parse('2026-09-02T00:00:00.000Z') }]
      }),
      store: { replace },
      now: () => '2026-09-01T12:00:00.000Z'
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'unavailable' })
    expect(replace).not.toHaveBeenCalled()
  })

  it('keeps only the latest common complete date set when the source histories differ', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow: async () => ({
        state: 'available' as const,
        btc: [...rows('BTC'), { ...rows('BTC').at(0)!, date: Date.parse('2026-08-26T00:00:00.000Z') }],
        eth: [...rows('ETH'), { ...rows('ETH').at(0)!, date: Date.parse('2026-08-25T00:00:00.000Z') }]
      }),
      store,
      now: () => '2026-09-01T12:00:00.000Z'
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(store.readAvailable({ asOf: '2026-09-01T12:00:00.000Z' })).resolves.toMatchObject({
      state: 'available',
      window: {
        btc: expect.arrayContaining([expect.objectContaining({ tradingDate: '2026-08-27' })]),
        eth: expect.arrayContaining([expect.objectContaining({ tradingDate: '2026-08-27' })])
      }
    })
  })

  it('merges a partial provider response with the last stored window instead of discarding prior dates', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const requestWindow = vi.fn()
      .mockResolvedValueOnce({ state: 'available' as const, btc: rows('BTC'), eth: rows('ETH') })
      .mockResolvedValueOnce({ state: 'partial' as const, btc: windowRows('BTC', ['2026-08-28', '2026-08-29', '2026-08-30', '2026-09-01']), eth: undefined })
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow,
      store,
      now: vi.fn().mockReturnValueOnce('2026-09-01T12:00:00.000Z').mockReturnValueOnce('2026-09-02T12:00:00.000Z')
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(store.readAvailable({ asOf: '2026-09-02T12:00:00.000Z' })).resolves.toMatchObject({
      state: 'available', window: {
        windowEnd: '2026-08-31',
        btc: expect.arrayContaining([expect.objectContaining({ tradingDate: '2026-08-27' })]),
        eth: expect.arrayContaining([expect.objectContaining({ tradingDate: '2026-08-27' })])
      }
    })
  })

  // 2026-11-19 真现场：源某一轮只回 22 天，下一轮又涨回 30 天，卡片上的窗口行数来回跳。
  // complete 却没有带来任何新交易日、还比上一份短 → 整轮不写，旧窗口原样，这一轮记成「没更新」。
  it('keeps the stored window when a complete answer is shorter and brings no new trading day', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const eightDays = ['2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31']
    const sixDays = ['2026-08-26', '2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31']
    const requestWindow = vi.fn()
      .mockResolvedValueOnce({
        state: 'available' as const,
        btc: windowRows('BTC', eightDays),
        eth: windowRows('ETH', eightDays)
      })
      .mockResolvedValueOnce({
        state: 'available' as const,
        btc: windowRows('BTC', sixDays),
        eth: windowRows('ETH', sixDays)
      })
    // 同一天里的两轮：真实现场就是 11-19 08:16 那一轮比上一轮少了一截。
    const now = vi.fn()
      .mockReturnValueOnce('2026-09-01T08:00:00.000Z')
      .mockReturnValueOnce('2026-09-01T12:00:00.000Z')
    const service = createEtfCurrentStateRefreshService({
      resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow,
      store,
      now
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    // 「没更新」不是「更新了但内容一样」：这一轮根本没写。
    await expect(service.refresh()).resolves.toEqual({ state: 'unchanged' })
    const after = await store.readAvailable({ asOf: '2026-09-01T12:00:00.000Z' })
    expect(after.state).toBe('available')
    // 旧窗口原样：丢掉的 08-27 还在，最后一天仍是 08-31。
    expect((after as { window: { windowEnd: string } }).window.windowEnd).toBe('2026-08-31')
    expect((after as { window: { btc: readonly unknown[] } }).window.btc).toHaveLength(8)
  })

  // 反过来：partial 那一轮照旧按行补，缺的日子来自上一份，**来源与「第一次进库」都还是旧行的**——
  // 补进来的旧日子不许被重新盖章成「这一轮才到」。
  it('keeps the previous source and first-seen time on the days a partial answer fills from the old window', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const requestWindow = vi.fn()
      .mockResolvedValueOnce({ state: 'available' as const, btc: rows('BTC'), eth: rows('ETH') })
      .mockResolvedValueOnce({
        state: 'partial' as const,
        btc: windowRows('BTC', ['2026-09-01']),
        eth: windowRows('ETH', ['2026-09-01'])
      })
    const now = vi.fn()
      .mockReturnValueOnce('2026-09-01T12:00:00.000Z')
      .mockReturnValueOnce('2026-09-02T12:00:00.000Z')
    const service = createEtfCurrentStateRefreshService({
      resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow,
      store,
      now
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    const after = await store.readAvailable({ asOf: '2026-09-02T12:00:00.000Z' })
    const btc = (after as { window: { btc: readonly { tradingDate: string; source: string; firstSeenAt?: string }[] } }).window.btc
    expect(btc).toHaveLength(6)
    const oldest = btc.find((row) => row.tradingDate === '2026-08-27')
    expect(oldest?.source).toBe('cryptoetf-etf-flows')
    // 旧日子保留它第一次进库的那一刻，不拿这一轮的时间冒充。
    expect(oldest?.firstSeenAt).toBe('2026-09-01T12:00:00.000Z')
  })

  it('replaces a rolling complete window when BTC has no update marker and ETH has one', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const requestWindow = vi.fn()
      .mockResolvedValueOnce({
        state: 'available' as const,
        btc: windowRows('BTC', ['2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01']),
        eth: windowRows('ETH', ['2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01'], true)
      })
      .mockResolvedValueOnce({
        state: 'available' as const,
        btc: windowRows('BTC', ['2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01', '2026-09-02'], false, 10),
        eth: windowRows('ETH', ['2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01', '2026-09-02'], true, 10)
      })
    const now = vi.fn()
      .mockReturnValueOnce('2026-09-01T12:00:00.000Z')
      .mockReturnValueOnce('2026-09-02T12:00:00.000Z')
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow,
      store,
      now
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(store.readAvailable({ asOf: '2026-09-02T12:00:00.000Z' })).resolves.toMatchObject({
      state: 'available',
      window: { windowEnd: '2026-09-01' }
    })
  })

  it('renews an unchanged marker-mixed provider window at its later operational time', async () => {
    const store = createEtfCurrentStateStore({ storage: createInMemoryEtfCurrentStateStorage() })
    const requestWindow = vi.fn(async () => ({
      state: 'available' as const,
      btc: windowRows('BTC', ['2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01']),
      eth: windowRows('ETH', ['2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01'], true)
    }))
    const now = vi.fn()
      .mockReturnValueOnce('2026-09-01T12:00:00.000Z')
      .mockReturnValueOnce('2026-09-01T13:00:00.000Z')
    const service = createEtfCurrentStateRefreshService({
        resolveFactSource: resolvedSource,
      isEnabled: async () => true,
      hasCredential: async () => true,
      requestWindow,
      store,
      now
    })

    await expect(service.refresh()).resolves.toEqual({ state: 'updated' })
    await expect(service.refresh()).resolves.toEqual({ state: 'unchanged' })
    await expect(store.readAvailable({ asOf: '2026-09-03T13:00:00.000Z' })).resolves.toMatchObject({
      state: 'available',
      verifiedAt: '2026-09-01T13:00:00.000Z'
    })
  })
})

/** Five complete days whose last three are a large net outflow, so the three-day rule fires. */
/** 23 个连续交易日（2026-07-27 起）：20 天基线 + 三天窗口，窗口值由调用方给。 */
function signalWindowDays(): string[] {
  const days: string[] = []
  let instant = Date.parse('2026-07-27T00:00:00.000Z')
  while (days.length < 23) {
    const day = new Date(instant).toISOString().slice(0, 10)
    const weekday = new Date(instant).getUTCDay()
    if (weekday !== 0 && weekday !== 6) days.push(day)
    instant += 86_400_000
  }
  return days
}

function outflowRows(asset: 'BTC' | 'ETH', window: readonly number[] = [-200_000_000, -200_000_000, -200_000_000]) {
  const flows = [...Array.from({ length: 20 }, () => 50_000_000), ...window.slice(-3)]
  if (flows.length !== 23) throw new Error('expected three window values')
  return signalWindowDays().map((tradingDate, index) => ({
    asset,
    date: Date.parse(`${tradingDate}T00:00:00.000Z`),
    change: index + 1,
    changeUsd: flows[index]!,
    list: [{ name: 'example', ticker: `${asset}-EXAMPLE` }]
  }))
}

function rows(asset: 'BTC' | 'ETH') {
  return ['2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01'].map((tradingDate, index) => ({
    asset,
    date: Date.parse(`${tradingDate}T00:00:00.000Z`),
    change: index + 1,
    changeUsd: asset === 'BTC' ? index + 1 : -(index + 1),
    list: [{ name: 'example', ticker: `${asset}-EXAMPLE` }]
  }))
}

function windowRows(asset: 'BTC' | 'ETH', tradingDates: readonly string[], includeUpdateTime = false, valueOffset = 0) {
  return tradingDates.map((tradingDate, index) => ({
    asset,
    date: Date.parse(`${tradingDate}T00:00:00.000Z`),
    change: valueOffset + index + 1,
    changeUsd: asset === 'BTC' ? valueOffset + index + 1 : -(valueOffset + index + 1),
    list: [{ name: 'example', ticker: `${asset}-EXAMPLE` }],
    ...(includeUpdateTime ? { updateTime: String(valueOffset + index + 1) } : {})
  }))
}
