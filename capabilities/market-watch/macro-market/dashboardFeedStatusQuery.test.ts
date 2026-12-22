import { dashboardFeedStatusPublicPolicy } from '@capabilities/market-watch/browser'
import { describe, expect, it } from 'vitest'

import { createDashboardFeedStatusQuery } from '@capabilities/market-watch/browser'

type Fakes = Readonly<{
  profiles?: Readonly<Record<string, Readonly<{ enabled?: boolean; credentialRef?: string | null }>>>
  credentials?: Readonly<Record<string, boolean>>
  notes?: Readonly<Record<string, string>>
  health?: Readonly<Record<string, Readonly<{ lastSuccessAt?: string; lastFailureAt?: string }>>>
  healthAll?: Readonly<Record<string, Readonly<{ lastSuccessAt?: string; lastFailureAt?: string }>>>
  throwOn?: string
  throwOnNote?: string
}>

function query(fakes: Fakes = {}) {
  return createDashboardFeedStatusQuery({
    resolveProfile: async (sourceId) => {
      if (fakes.throwOn === sourceId) throw new Error('profile-unavailable')
      return fakes.profiles?.[sourceId] ?? { enabled: false, credentialRef: null }
    },
    hasCredential: async credentialRef => fakes.credentials?.[credentialRef] === true,
    readNote: key => {
      if (fakes.throwOnNote === key) throw new Error('notes-unavailable')
      return fakes.notes?.[key]
    },
    readHealth: sourceId => fakes.health?.[sourceId] ?? {},
    ...(fakes.healthAll === undefined ? {} : { readHealthAll: async () => fakes.healthAll })
  })
}

const keyed = (sourceId: string, enabled = true) => ({ [sourceId]: { enabled, credentialRef: sourceId } })

describe('dashboard feed status query', () => {
  it('reports one entry per admitted source, in the strip\'s reading order', async () => {
    const status = await query().status()
    // 契约里每个源都在输出里有位置（扩源漏一条会在这里红），顺序就是契约的顺序。
    expect(status.map(source => source.sourceId)).toEqual([...dashboardFeedStatusPublicPolicy.sourceIds])
    expect(status).toHaveLength(dashboardFeedStatusPublicPolicy.sourceIds.length)
  })

  it('separates unconfigured from configured-but-disabled', async () => {
    const unconfigured = (await query({ profiles: keyed('realmarketapi-market'), credentials: {} }).status())[0]
    expect(unconfigured).toMatchObject({ enabled: true, hasCredential: false })
    const disabled = (await query({ profiles: keyed('realmarketapi-market', false), credentials: { 'realmarketapi-market': true } }).status())[0]
    expect(disabled).toMatchObject({ enabled: false, hasCredential: true })
  })

  it('reads the failure code from the last tick\'s own outcome note, and only when it failed', async () => {
    const failed = (await query({
      profiles: keyed('realmarketapi-market'), credentials: { 'realmarketapi-market': true },
      notes: { 'realmarketapi.lastOutcome': 'unavailable:credential-rejected', 'realmarketapi.lastFailureCode': 'credential-rejected' }
    }).status())[0]
    expect(failed.failureCode).toBe('credential-rejected')

    // A later success is the last word: the older failure code must not outlive it.
    const recovered = (await query({
      profiles: keyed('realmarketapi-market'), credentials: { 'realmarketapi-market': true },
      notes: {
        'realmarketapi.lastOutcome': 'stored', 'realmarketapi.lastFailureCode': 'credential-rejected',
        'realmarketapi.lastRunAtMs': '1700000000000'
      }
    }).status())[0]
    expect(recovered.failureCode).toBeUndefined()
    expect(recovered.lastSuccessAtMs).toBe(1_700_000_000_000)
  })

  it('drops an outcome code the boundary cannot name instead of forwarding the material', async () => {
    const hostile = await query({
      profiles: keyed('realmarketapi-market'), credentials: { 'realmarketapi-market': true },
      notes: {
        'realmarketapi.lastOutcome': 'unavailable:https://api.realmarketapi.com/v1/price?apikey=SECRET0123456789',
        'realmarketapi.lastFailureCode': 'apikey=SECRET0123456789'
      }
    }).status()
    const serialised = JSON.stringify(hostile)
    expect(serialised).not.toContain('SECRET')
    expect(serialised).not.toContain('apikey')
    expect(serialised).not.toContain('realmarketapi.com')
    expect(hostile[0].failureCode).toBeUndefined()
  })

  it('takes Twelve Data\'s last successful tick from its own note and FRED\'s from the pipeline health', async () => {
    const status = await query({
      profiles: { ...keyed('twelve-data-market'), ...keyed('fred-rates-liquidity') },
      credentials: { 'twelve-data-market': true, 'fred-rates-liquidity': true },
      notes: { lastRunAtMs: '1700000000000' },
      health: { 'fred-rates-liquidity': { lastSuccessAt: '2026-09-14T12:00:00.000Z' } }
    }).status()
    expect(status.find(source => source.sourceId === 'twelve-data-market')?.lastSuccessAtMs).toBe(1_700_000_000_000)
    expect(status.find(source => source.sourceId === 'fred-rates-liquidity')?.lastSuccessAtMs).toBe(Date.parse('2026-09-14T12:00:00.000Z'))
  })

  it('reads the unified source-health batch once per status call and uses FRED\'s latest success', async () => {
    let calls = 0
    const batch = createDashboardFeedStatusQuery({
      resolveProfile: async () => ({ enabled: true, credentialRef: null }),
      hasCredential: async () => false,
      readNote: () => undefined,
      readHealthAll: async () => {
        calls += 1
        return { 'fred-rates-liquidity': { lastSuccessAt: '2026-09-14T12:00:00.000Z' } }
      }
    })
    const status = await batch.status()
    expect(calls).toBe(1)
    expect(status.find(source => source.sourceId === 'fred-rates-liquidity')?.lastSuccessAtMs)
      .toBe(Date.parse('2026-09-14T12:00:00.000Z'))
  })

  it('keeps every source readable when the batch health read fails', async () => {
    const batch = createDashboardFeedStatusQuery({
      resolveProfile: async () => ({ enabled: true, credentialRef: null }),
      hasCredential: async () => false,
      readNote: () => undefined,
      readHealthAll: async () => { throw new Error('health unavailable') }
    })
    const status = await batch.status()
    expect(status.map(source => source.sourceId)).toEqual([...dashboardFeedStatusPublicPolicy.sourceIds])
    expect(status.find(source => source.sourceId === 'fred-rates-liquidity')?.lastSuccessAtMs).toBeUndefined()
  })

  it('collapses one unreadable source to "not enabled, not keyed" without failing its neighbours', async () => {
    const status = await query({
      profiles: { ...keyed('twelve-data-market') }, credentials: { 'twelve-data-market': true }, throwOn: 'realmarketapi-market'
    }).status()
    expect(status[0]).toMatchObject({ sourceId: 'realmarketapi-market', enabled: false, hasCredential: false })
    expect(status[1]).toMatchObject({ sourceId: 'twelve-data-market', enabled: true, hasCredential: true })
  })

  it('names the instrument a plan no longer carries, even though the tick itself succeeded', async () => {
    // 真机 2026-11-16：黄金进了库、美元被拒，运行级是 stored，所以 failureCode 是空的；
    // 品种级失败必须自己说出来，否则源状态永远只报"正常"。
    const source = (await query({
      profiles: keyed('realmarketapi-market'), credentials: { 'realmarketapi-market': true },
      notes: {
        'realmarketapi.lastOutcome': 'stored',
        'realmarketapi.lastSymbolFailures': 'DXY:symbol-not-supported',
        'realmarketapi.lastRunAtMs': '1700000000000'
      }
    }).status())[0]
    expect(source.failureCode).toBeUndefined()
    expect(source.symbolFailures).toEqual([{ symbol: 'DXY', failureCode: 'symbol-not-supported' }])
  })

  it('treats an empty symbol note as "none this tick", and drops entries it cannot name', async () => {
    const cleared = (await query({
      profiles: keyed('realmarketapi-market'), credentials: { 'realmarketapi-market': true },
      notes: { 'realmarketapi.lastOutcome': 'stored', 'realmarketapi.lastSymbolFailures': '' }
    }).status())[0]
    // 空串是"这一轮没有品种失败"，不是"读不到备注"。
    expect(cleared.symbolFailures).toBeUndefined()

    const noisy = (await query({
      profiles: keyed('realmarketapi-market'), credentials: { 'realmarketapi-market': true },
      notes: { 'realmarketapi.lastOutcome': 'stored', 'realmarketapi.lastSymbolFailures': 'DXY:made-up,BAD SYMBOL:rate-limited,XAUUSD:rate-limited' }
    }).status())[0]
    // 只留下我们认得出的那一对：未知码与非请求码都不许过界。
    expect(noisy.symbolFailures).toEqual([{ symbol: 'XAUUSD', failureCode: 'rate-limited' }])
  })
})


describe('a notes read that throws', () => {
  it('degrades only that source, never the whole table', async () => {
    // 真机塌表的真因：`readNote` 没有 per-source 保护，单条备注读失败会让 status() 整个 reject。
    const status = await query({
      profiles: { ...keyed('realmarketapi-market'), ...keyed('twelve-data-market') },
      notes: { 'realmarketapi.lastOutcome': 'unavailable:credential-rejected' },
      throwOnNote: 'realmarketapi.lastOutcome'
    }).status()
    // 整表仍可用，且覆盖契约里的每一个源。
    expect(status.map(source => source.sourceId)).toEqual([...dashboardFeedStatusPublicPolicy.sourceIds])
    // 受影响的那一源没有失败码（读不到就是读不到），其它源照旧。
    const broken = status.find(source => source.sourceId === 'realmarketapi-market')!
    expect(broken.failureCode).toBeUndefined()
    const other = status.find(source => source.sourceId === 'twelve-data-market')!
    expect(other).toBeDefined()
  })
})
