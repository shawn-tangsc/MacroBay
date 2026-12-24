import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createJobRuntime } from '@platform/jobs'
import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { configureDerivativesRuntime } from '../entry/configureDerivativesRuntime'
import { FUTURES_CROWDING_CADENCE_MS } from '../contracts/futuresCrowdingReadPath'
import { POSITIONING_SIGNAL_JOB_ID } from '../contracts/derivativesIdentity'
import { futuresCrowdingCollectionPolicy } from '../futures-crowding/futuresCrowdingCollector'
import {
  configureDerivativesReadPorts,
  derivativesQueryReadServices,
  derivativesReadPorts,
  derivativesReadPortsConfigured
} from './derivativesReadPorts'
import { createDerivativesOwnedReadPorts } from './derivativesOwnedReadPorts'

/**
 * 能力自建读口（统一端口路径）：这些读口的实现归 derivatives，不再由产品把现成实现传进来。
 * 跨能力只走 `ports.readPorts`（`data-sources` 的凭据/档案、`sentiment` 的恐贪快照）。
 */
const AS_OF = '2026-12-21T00:00:00.000Z'
const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mi-derivatives-read-ports-'))
  dirs.push(dir)
  return dir
}

const jsonResponse = (body: unknown) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify(body)
}) as unknown as Response

const binanceRatioRows = [
  { symbol: 'BTCUSDT', longShortRatio: '2.1', timestamp: Date.parse(AS_OF) - 3_600_000 }
]

const liquidationPayload = {
  data: {
    lastPrice: 44_000,
    rangeLow: 40_000,
    rangeHigh: 48_000,
    data: [
      {
        instrument: { CexName: 'Binance' },
        liqMap_Lv2: { '41000': [[41_000, 1_000_000, null, null]] }
      }
    ]
  }
}

function fakeFetch() {
  return vi.fn(async (url: string, _init?: RequestInit) => {
    if (url.includes('fapi.binance.com')) return jsonResponse(binanceRatioRows)
    if (url.includes('/futures/liquidation/')) return jsonResponse(liquidationPayload)
    return jsonResponse({})
  })
}

const dataSourcesPort = {
  crossAssetProfiles: {
    getProfile: async () => undefined,
    resolveProfile: async () => ({ credentialRef: 'ref-zero-x' })
  },
  sourceCredentials: { getByRef: async (ref: string) => (ref === 'ref-zero-x' ? { apiKey: 'test-key' } : null) },
  requestGovernanceQueue: { enqueue: async () => undefined, close: () => undefined }
}

afterEach(() => {
  configureDerivativesRuntime(undefined)
  configureDerivativesReadPorts(undefined)
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('createDerivativesOwnedReadPorts：能力自建合约拥挤度与驾驶舱读口', () => {
  it('自建全部读口：币安多空比走 platformFetch，0xRouter 带凭据头，快照/驾驶舱读库', async () => {
    const platformFetch = fakeFetch() as unknown as typeof fetch
    const readPorts = createCapabilityReadPortLookup([
      { capabilityId: 'data-sources', readPorts: dataSourcesPort },
      {
        capabilityId: 'sentiment',
        readPorts: {
          queryFearGreedSnapshot: async () => ({
            state: 'available', asOf: AS_OF, score: 55, bucket: 'greed', observedAt: AS_OF
          })
        }
      }
    ])
    const ports = createDerivativesOwnedReadPorts({ dataDir: tempDir(), platformFetch, readPorts })

    expect(ports.hasFuturesCrowding?.()).toBe(true)
    expect(typeof ports.queryLongShortRatio).toBe('function')
    expect(typeof ports.queryLiquidationMapReference).toBe('function')
    expect(typeof ports.queryFootprintDensity).toBe('function')
    expect(typeof ports.queryCockpitReadings).toBe('function')
    expect(typeof ports.queryCockpitExtras).toBe('function')
    expect(typeof ports.queryFuturesCrowdingSnapshot).toBe('function')

    // 快照只读库：还没采过时为 empty，不伪造数据。
    await expect(ports.queryFuturesCrowdingSnapshot!({ asOf: AS_OF })).resolves.toEqual({ state: 'empty' })

    await expect(ports.queryLongShortRatio!({ asOf: AS_OF, asset: 'btc' })).resolves.toMatchObject({
      state: 'available', asOf: AS_OF, asset: 'btc'
    })
    const calls = platformFetch as unknown as ReturnType<typeof fakeFetch>
    const binanceCall = calls.mock.calls.find(([url]) => String(url).includes('fapi.binance.com'))
    expect(binanceCall).toBeDefined()

    await expect(ports.queryLiquidationMapReference!({ asOf: AS_OF, asset: 'btc' })).resolves.toMatchObject({
      state: 'available', asOf: AS_OF, asset: 'btc', lastPrice: 44_000
    })
    const routerCall = calls.mock.calls.find(([url]) => String(url).includes('0xrouter.app'))
    expect(routerCall).toBeDefined()
    expect(routerCall![1]?.headers).toMatchObject({ 'X-My-Token': 'test-key' })

    // 刚才的多空比已由读口回写同一张库，快照跟着读到同一个库（不另起一份）。
    await expect(ports.queryFuturesCrowdingSnapshot!({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'available',
      ratios: { btc: { topPositions: 2.1 } }
    })
    await expect(ports.queryCockpitExtras!({ asOf: AS_OF, asset: 'btc' })).resolves.toBeDefined()
  })

  it('没有 data-sources 凭据时不发 0xRouter 请求，读数显式 unavailable', async () => {
    const rawFetch = fakeFetch()
    const readPorts = createCapabilityReadPortLookup([])
    const ports = createDerivativesOwnedReadPorts({
      dataDir: tempDir(),
      platformFetch: rawFetch as unknown as typeof fetch,
      readPorts
    })

    await expect(ports.queryLiquidationMapReference!({ asOf: AS_OF, asset: 'btc' })).resolves.toMatchObject({
      state: 'unavailable'
    })
    expect(rawFetch.mock.calls.some(([url]) => String(url).includes('0xrouter.app'))).toBe(false)
  })

  it('configureDerivativesRuntime(统一端口) 自动绑定自建读口与 IPC 读服务', async () => {
    const platformFetch = fakeFetch() as unknown as typeof fetch
    const readPorts = createCapabilityReadPortLookup([
      { capabilityId: 'data-sources', readPorts: dataSourcesPort },
      { capabilityId: 'derivatives', readPorts: derivativesReadPorts }
    ])
    const registered: string[] = []
    configureDerivativesRuntime({
      now: () => AS_OF,
      readPorts,
      dataDir: tempDir(),
      platformFetch,
      productId: 'test-product',
      ipc: {
        register: (_productId: string, method: string) => { registered.push(method) },
        emit: () => undefined
      } as never
    })

    expect(derivativesReadPortsConfigured()).toBe(true)
    expect(registered.length).toBeGreaterThan(0)
    await expect(derivativesQueryReadServices().queryLongShortRatio({ asOf: AS_OF, asset: 'btc' })).resolves.toMatchObject({
      state: 'available', asOf: AS_OF
    })
    expect(derivativesReadPorts.funding.hasFuturesCrowding?.()).toBe(true)
    await expect(derivativesReadPorts.funding.queryFuturesCrowdingSnapshot?.({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'available'
    })
  })
})

/**
 * 0.5.2 把 `intelligenceModuleRuntimes.ts` 删掉后，合约拥挤度三条采集作业的调度注册
 * 随旧装配根一起消失：库打开、读口都在，但没有任何生产代码把作业挂到 jobRuntime，
 * 周期采集静默停了（见 2026-12-22 的排查）。这一组用例钉住生产装配入口确实接线。
 */
describe('合约拥挤度采集调度接线：统一端口装配', () => {
  const jobs = futuresCrowdingCollectionPolicy.jobs
  const crowdingJobIds = new Set<string>(Object.values(jobs))
  const crowdSchedulesOf = <T extends Readonly<{ id: string }>>(entries: readonly T[]): readonly T[] =>
    entries.filter((entry) => crowdingJobIds.has(entry.id))

  const profileDataSources = (enabled: (sourceId: string) => boolean | 'throw') => ({
    crossAssetProfiles: {
      getProfile: async () => undefined,
      resolveProfile: async (sourceId: string) => {
        const state = enabled(sourceId)
        if (state === 'throw') throw new Error('profile-store-unavailable')
        return { sourceId, enabled: state, credentialRef: 'ref-zero-x' }
      }
    },
    sourceCredentials: { getByRef: async () => null },
    requestGovernanceQueue: { enqueue: async () => undefined, close: () => undefined }
  })

  it('装配入口把三条作业挂到运行时：ratio 每小时、footprint/liquidation 每 4 小时，audience 为 user', async () => {
    const runtime = createJobRuntime()
    try {
      configureDerivativesRuntime({
        now: () => AS_OF,
        readPorts: createCapabilityReadPortLookup([
          { capabilityId: 'data-sources', readPorts: profileDataSources(() => true) }
        ]),
        dataDir: tempDir(),
        platformFetch: fakeFetch() as unknown as typeof fetch,
        jobRuntime: runtime
      })
      await vi.waitFor(() => {
        expect(crowdSchedulesOf(runtime.listSchedules()).map((entry) => entry.id).sort()).toEqual(
          [jobs.ratio, jobs.footprint, jobs.liquidation].sort()
        )
        expect(runtime.listSchedules().some((entry) => entry.id === POSITIONING_SIGNAL_JOB_ID)).toBe(true)
      })
      const crowdSchedules = crowdSchedulesOf(runtime.listSchedules())
      const byId = new Map(crowdSchedules.map((entry) => [entry.id, entry]))
      expect(byId.get(jobs.ratio)?.trigger).toEqual({
        kind: 'interval', intervalMs: FUTURES_CROWDING_CADENCE_MS.ratio, anchor: 'lastComplete'
      })
      expect(byId.get(jobs.footprint)?.trigger).toEqual({
        kind: 'interval', intervalMs: FUTURES_CROWDING_CADENCE_MS.footprint, anchor: 'lastComplete'
      })
      expect(byId.get(jobs.liquidation)?.trigger).toEqual({
        kind: 'interval', intervalMs: FUTURES_CROWDING_CADENCE_MS.liquidation, anchor: 'lastComplete'
      })
      expect(crowdSchedules.map((entry) => entry.audience)).toEqual(['user', 'user', 'user'])
      // X5/X6 之后同一装配还挂一条 15 分钟的戌狗信号作业（internal，不进读者定时任务表）；它不属于 crowding 三条，单独断言存在。
      const signalJob = runtime.listSchedules().find((entry) => entry.id === POSITIONING_SIGNAL_JOB_ID)
      expect(signalJob).toMatchObject({
        id: POSITIONING_SIGNAL_JOB_ID,
        audience: 'internal',
        trigger: { kind: 'interval', intervalMs: 15 * 60_000, anchor: 'lastComplete' }
      })
    } finally {
      runtime.stopAll()
    }
  })

  it('源项关掉的那条不挂、按作业 id 摘掉；footprint 借 ratio 那格', async () => {
    const schedules = new Set<string>()
    const removed: string[] = []
    const jobRuntime = {
      registerHandler: () => undefined,
      setSchedule: (definition: { id: string }) => { schedules.add(definition.id) },
      removeSchedule: (id: string) => { schedules.delete(id); removed.push(id) }
    } as never
    configureDerivativesRuntime({
      now: () => AS_OF,
      readPorts: createCapabilityReadPortLookup([
        {
          capabilityId: 'data-sources',
          readPorts: profileDataSources((sourceId) => sourceId !== '0xrouter-futures-liquidation-map')
        }
      ]),
      dataDir: tempDir(),
      platformFetch: fakeFetch() as unknown as typeof fetch,
      jobRuntime
    })
    await vi.waitFor(() => {
      expect(removed).toContain(jobs.liquidation)
      expect(schedules.has(jobs.ratio)).toBe(true)
      expect(schedules.has(jobs.footprint)).toBe(true)
    })
    expect([...schedules].filter((id) => crowdingJobIds.has(id)).sort()).toEqual([jobs.ratio, jobs.footprint].sort())
    expect(schedules.has(POSITIONING_SIGNAL_JOB_ID)).toBe(true)
  })

  it('源档案读不到时按关闭处理：一条定义都不挂（fail-closed，不花额度）', async () => {
    const schedules = new Set<string>()
    const removed: string[] = []
    const jobRuntime = {
      registerHandler: () => undefined,
      setSchedule: (definition: { id: string }) => { schedules.add(definition.id) },
      removeSchedule: (id: string) => { schedules.delete(id); removed.push(id) }
    } as never
    configureDerivativesRuntime({
      now: () => AS_OF,
      readPorts: createCapabilityReadPortLookup([
        { capabilityId: 'data-sources', readPorts: profileDataSources(() => 'throw') }
      ]),
      dataDir: tempDir(),
      platformFetch: fakeFetch() as unknown as typeof fetch,
      jobRuntime
    })
    await vi.waitFor(() => {
      expect(removed.filter((id) => crowdingJobIds.has(id)).sort()).toEqual([jobs.ratio, jobs.footprint, jobs.liquidation].sort())
      expect(removed).toContain(POSITIONING_SIGNAL_JOB_ID)
    })
    expect(schedules.size).toBe(0)
  })
})
