import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

const capturedEtfStaleAfterMs = vi.hoisted(() => [] as number[])

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/intelligence-module-market-data-test' },
  net: { fetch: vi.fn(async () => new Response('{}', { status: 200 })) }
}))

vi.mock('@capabilities/funds-ledger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capabilities/funds-ledger')>()
  return {
    ...actual,
    createCapitalConditionsSnapshotQueryService: (
      deps: Parameters<typeof actual.createCapitalConditionsSnapshotQueryService>[0]
    ) => {
      capturedEtfStaleAfterMs.push(deps.etfStaleAfterMs)
      return actual.createCapitalConditionsSnapshotQueryService(deps)
    }
  }
})

import { createJobRuntime } from '@platform/jobs'
import { net } from 'electron'

import {allSources } from './application/providerRegistry'
import { intelligenceCollectJobId } from './application/sourceRuntimeOrchestrator'
import { createIntelligenceStores } from './intelligenceModuleStores'
import { createIntelligenceMarketData } from './intelligenceModuleMarketData'
import { resolveFactSource } from '@capabilities/briefing/browser'
import { marketPulsePolicy } from '@capabilities/briefing/browser'

/**
 * M3 抽出来的这一段自己的用例（2026-11-15 拆分 `intelligenceModule.ts`）。
 *
 * 核心是**就绪解析的相等断言**：`etf-net-flow` 由谁供，是启动链上的判断——声明了、读者开着、
 * 作业真的注册着、就绪为 live 才算候选。这段逻辑搬到工厂里之后，**同一份输入必须给出与搬前
 * 逐项相同的结果**；「跑起来没报错」证明不了这件事。所以这里在测试里重写一遍判据当 oracle，
 * 与工厂的输出比。工厂要是漏了某个条件（例如把「作业注册」丢掉），这里立刻红。
 */
const directories: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mi-market-data-'))
  directories.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of directories) rmSync(dir, { recursive: true, force: true })
  directories.length = 0
})

/**
 * 真实的存储 + 可控的 profile 与排期。
 *
 * `profileStore` 必须可控：判定链里「读者开着」那一环要是走注册表默认值，多数源默认关，
 * 用例会**永远只走到 none**，把「作业注册」那一环删掉也不会红——那是假绿。
 */
async function marketData(input: {
  scheduledJobIds: readonly string[]
  enabledSourceIds: readonly string[]
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}) {
  const { scheduledJobIds, enabledSourceIds, log } = input
  const dataDir = tempDir()
  const stores = createIntelligenceStores({
    dataDir,
    getAppLanguage: async () => 'zh-CN' as const,
    timeZone: () => 'UTC'
  })
  /* 真作业运行时（市场数据装配会 `registerHandler`/`setSchedule`），只把「已注册的排期」换成可控值。 */
  const real = createJobRuntime()
  const jobRuntime = new Proxy(real, {
    get(target, property) {
      if (property === 'listSchedules') return () => scheduledJobIds.map((id) => ({ id }))
      const value = Reflect.get(target, property) as unknown
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    }
  }) as unknown as Parameters<typeof createIntelligenceMarketData>[0]['jobRuntime']
  const profileStore = {
    resolveProfile: async (sourceId: string) => ({ sourceId, enabled: enabledSourceIds.includes(sourceId) })
  } as never
  const created = createIntelligenceMarketData({
    jobRuntime,
    dataDir,
    profileStore,
    credentialStore: stores.credentialStore,
    pipeline: stores.pipeline,
    macroMarketStore: stores.macroMarketStore,
    macroCalendarEvidenceArchive: stores.macroCalendarEvidenceArchive,
    timeZone: () => 'UTC',
    platformFetch: net.fetch as never,
    ...(log === undefined ? {} : { log })
  })
  return { created, stores, profileStore, dataDir }
}

/** 搬前的判据，一字不差地写在测试里当 oracle。 */
async function expectedResolution(
  profileStore: { resolveProfile: (sourceId: string) => Promise<{ enabled: boolean }> },
  scheduledJobIds: readonly string[]
) {
  const scheduled = new Set(scheduledJobIds)
  const declared = allSources().filter((source) => source.provides?.includes('etf-net-flow') === true)
  const candidates = []
  for (const source of declared) {
    const profile = await profileStore.resolveProfile(source.sourceId)
    candidates.push({
      sourceId: source.sourceId,
      provides: source.provides!,
      enabled: profile.enabled,
      jobRegistered: scheduled.has(intelligenceCollectJobId(source.sourceId)),
      readiness: source.readiness
    })
  }
  return resolveFactSource({ factId: 'etf-net-flow', sources: candidates })
}

const DECLARED = allSources().filter((source) => source.provides?.includes('etf-net-flow') === true)

describe('intelligenceModule 市场数据段', () => {
  it('读者开着但没有注册采集作业时解析成 none——「注册」那一环不能丢', async () => {
    const enabled = DECLARED.map((source) => source.sourceId)
    const { created, profileStore } = await marketData({ scheduledJobIds: [], enabledSourceIds: enabled })
    expect(await created.resolveEtfFactSource()).toEqual(await expectedResolution(profileStore, []))
    expect(await created.resolveEtfFactSource()).toEqual({ kind: 'none' })
  })

  it('两源都开着且都注册了作业时，按优先级取主源——不再是 conflict（用户 2026-11-17）', async () => {
    const enabled = DECLARED.map((source) => source.sourceId)
    const scheduled = DECLARED.map((source) => intelligenceCollectJobId(source.sourceId))
    const { created } = await marketData({ scheduledJobIds: scheduled, enabledSourceIds: enabled })
    const actual = await created.resolveEtfFactSource()
    // 主源 CryptoETF 在前：备源开着也不会把结果顶成 conflict，更不会让两源都不采。
    expect(actual).toEqual({ kind: 'resolved', sourceId: 'cryptoetf-etf-flows' })
    expect(await created.resolveEtfFactSource()).toEqual(actual)
  })

  it('主源关掉时退到备源 0xRouter——「互相补充」的那一半', async () => {
    const scheduled = DECLARED.map((source) => intelligenceCollectJobId(source.sourceId))
    const { created } = await marketData({ scheduledJobIds: scheduled, enabledSourceIds: ['0xrouter-aggregate-provider'] })
    expect(await created.resolveEtfFactSource()).toEqual({ kind: 'resolved', sourceId: '0xrouter-aggregate-provider' })
  })

  it('读者关着时，即使作业注册着也解析成 none——「开关」那一环不能丢', async () => {
    const scheduled = DECLARED.map((source) => intelligenceCollectJobId(source.sourceId))
    const { created, profileStore } = await marketData({ scheduledJobIds: scheduled, enabledSourceIds: [] })
    expect(await created.resolveEtfFactSource()).toEqual(await expectedResolution(profileStore, scheduled))
    expect(await created.resolveEtfFactSource()).toEqual({ kind: 'none' })
  })

  /**
   * 只证明存储会「想到要记一笔」是不够的：还要证明这一笔**真的接到了装配层那根线上**。
   * 没有这条，把 `log` 从工厂的入参漏掉不会有任何用例红——那正是日历线「加了留痕、实际没有」的形状。
   */
  it('旧版稳定币状态被丢掉时，诊断走装配层注入的日志出口', async () => {
    const lines: { level: string; event: string; fields?: Record<string, unknown> }[] = []
    const { created, dataDir } = await marketData({
      scheduledJobIds: [],
      enabledSourceIds: ['defillama-stablecoins'],
      log: (level, event, fields) => { lines.push({ level, event, ...(fields === undefined ? {} : { fields }) }) }
    })
    writeFileSync(join(dataDir, 'capital-conditions-state.json'), JSON.stringify({
      schemaVersion: 1,
      snapshot: {
        coreCurrentUsd: 310, change1dUsd: 10, change1dPercent: 3.3, change7dUsd: 10, change7dPercent: 3.3,
        change30dUsd: 30, change30dPercent: 10.7, observedAt: '2026-10-30T23:50:00.000Z', verifiedAt: '2026-10-30T23:50:00.000Z'
      },
      health: {
        status: 'healthy', lastAttemptAt: '2026-10-30T23:50:00.000Z', lastSuccessAt: '2026-10-30T23:50:00.000Z',
        consecutiveFailures: 0, snapshotReplaceCount: 1, snapshotNoWriteCount: 0, rejectionCount: 0, responseBodyTooLargeCount: 0
      }
    }), 'utf8')

    // 读一次状态就会触发迁移；这里是读者真的会走的那条路（资金面卡的快照查询）。
    await created.capitalConditionsQuery.query({ asOf: '2026-10-31T13:00:00.000Z', allowStale: true })

    const dropped = lines.filter((line) => line.event === 'capital-conditions.state-version-dropped')
    expect(dropped).toHaveLength(1)
    expect(dropped[0]).toMatchObject({ level: 'warn', fields: { storedSchemaVersion: 1, droppedSnapshot: true } })
  })

  it('装配出的市场数据读口都在（少一个，看板或日历的读口就断一条）', async () => {
    const { created } = await marketData({ scheduledJobIds: [], enabledSourceIds: [] })
    expect(typeof created.resolveEtfFactSource).toBe('function')
    expect(typeof created.dashboardFeedStatus.status).toBe('function')
    expect(created.fundingRateHistoryStore).toBeTruthy()
    expect(created.perpetualPositioningStore).toBeTruthy()
    expect(created.etfCurrentStateRefresh).toBeTruthy()
    expect(created.zeroXRouterCalendarEvidenceAdmission).toBeTruthy()
    expect(created.capitalConditions).toBeTruthy()
    expect(created.macroMarket).toBeTruthy()
  })

  it('装配传给 query service 的 etfStaleAfterMs 严格等于契约值（渲染层不注入、只读契约）', async () => {
    capturedEtfStaleAfterMs.length = 0
    await marketData({ scheduledJobIds: [], enabledSourceIds: [] })
    expect(capturedEtfStaleAfterMs).toEqual([marketPulsePolicy.etfStaleAfterMs])
  })
})
