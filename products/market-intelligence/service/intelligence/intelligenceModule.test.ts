import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const testUserData = join(tmpdir(), 'market-intelligence-module-test')

function moduleHistoryPayload() {
  return ['2026-08-12', '2026-08-13', '2026-08-14', '2026-08-15', '2026-08-16', '2026-08-17', '2026-08-18'].map((tradingDate, index) => ({
    date: String(Date.parse(`${tradingDate}T00:00:00.000Z`) / 1_000),
    totalCirculating: { peggedUSD: 100 + index },
    totalCirculatingUSD: { peggedUSD: 100 + index }
  }))
}

vi.mock('electron', () => ({
  app: { getPath: () => testUserData },
  net: { fetch: vi.fn(async () => new Response('{}', { status: 200 })) }
}))

import { createJobRuntime } from '@platform/jobs'
import { net } from 'electron'

import { getIntelligenceModule, resetIntelligenceModuleForTests, type IntelligenceModulePlatformHooks } from './intelligenceModule'
import type { CapitalConditionsPlatformFetch } from '@capabilities/funds-ledger'
import { intelligenceCollectJobId } from '@capabilities/data-sources'
import { INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB } from '@capabilities/data-sources'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
const { recoverRuns: RECOVER_MARKET_ANALYSIS_RUNS_JOB, freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, run: RUN_MARKET_ANALYSIS_JOB, verifyPredictions: VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB } = analysisRunJobIds('market-intelligence')
import { dailyMacroTriggerPolicy, isScheduledSlotTriggerKey } from '@capabilities/market-watch/browser'
import { access } from 'node:fs/promises'

/** The module now requires its platform hooks on the first call; the mocked net.fetch stands in. */
const platformHooks = (
  platformFetch: CapitalConditionsPlatformFetch = net.fetch
): IntelligenceModulePlatformHooks => ({ platformFetch, getTimeZone: () => 'UTC' })

beforeEach(async () => {
  resetIntelligenceModuleForTests()
  // Scheduled work from the previous test can still be finishing; retry the directory removal
  // instead of failing the next test with a transient ENOTEMPTY/ENOENT.
  await rm(testUserData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

afterEach(async () => {
  resetIntelligenceModuleForTests()
  await rm(testUserData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('intelligence module calendar evidence composition', () => {
  // 全量并发跑时这个用例会超过 vitest 默认的 5s（它要初始化整个模块并读真实文件），
  // 单独跑却是毫秒级；给足时间，避免把 CI 变成随机红。
  it('arms the market-analysis runtime and its startup work only once the capability is enabled', { timeout: 20_000 }, async () => {
    const jobRuntime = createJobRuntime()
    const module = getIntelligenceModule(jobRuntime, platformHooks())

    // Off by default: nothing is scheduled and no startup job is queued, so an install that never
    // turned the capability on cannot spend a model call.
    await vi.waitFor(() => expect(jobRuntime.listSchedules().some(definition => definition.id === RECOVER_MARKET_ANALYSIS_RUNS_JOB)).toBe(false))
    expect(jobRuntime.listRuns({ handlerId: RECOVER_MARKET_ANALYSIS_RUNS_JOB })).toHaveLength(0)
    // 关着的时候连冻结也不许排：开关是「要不要花这笔调用」的唯一入口。
    expect(jobRuntime.listRuns({ handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB })).toHaveLength(0)
    expect(jobRuntime.listRuns({ handlerId: RUN_MARKET_ANALYSIS_JOB })).toHaveLength(0)

    await module.marketAnalysisRuntime.updateSettings({ enabled: true })

    // The full suite runs many job/SQLite workers; the default 1s wait is too tight under load.
    await vi.waitFor(() => {
      expect(jobRuntime.listRuns({ handlerId: RECOVER_MARKET_ANALYSIS_RUNS_JOB })).toHaveLength(1)
    }, { timeout: 5_000, interval: 50 })
    expect(jobRuntime.listSchedules().map(definition => definition.id)).toEqual(expect.arrayContaining([
      RECOVER_MARKET_ANALYSIS_RUNS_JOB, VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB
    ]))
    // 冻结不再是「一次都没有」：每日兜底的启动实例（`489092955e`，随后 deef3e162 / b7a2f9f33
    // 补原因码与触发键）在打开时问一次「今天该出的那份排程读数还没出就补上」，它排的就是一次冻结。
    // 判据改成**每一次冻结都挂在那条排程上**——有别的触发源混进来，才说明开关被绕过。
    // 排程里能排冻结的不止每日那条：三盘开盘（asia/europe/us.open）的定时盘口同样走这条冻结
    // （2026-12-16 起启动补跑会带出 schedule.europe.open），两条都是排程自带的触发键。
    const isScheduledTrigger = (key: unknown): boolean =>
      key === dailyMacroTriggerPolicy.triggerKey ||
      (typeof key === 'string' && isScheduledSlotTriggerKey(key))
    for (const run of jobRuntime.listRuns({ handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB })) {
      expect(isScheduledTrigger((run.payload as { triggerKey?: string }).triggerKey)).toBe(true)
    }
    // 分析运行同理：只许来自排程的触发键，不许是「随便找一条情报重跑」。
    for (const run of module.marketAnalysisRuntime.repository.listRuns()) {
      expect(isScheduledTrigger(run.triggerKey), `分析运行 ${run.id} 的触发键 ${run.triggerKey} 不是排程键`).toBe(true)
    }
    expect(jobRuntime.listRuns({ handlerId: VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB })).toHaveLength(1)
  })

  it('exposes the main-process-only 0xRouter calendar evidence admission service without registering a calendar job', () => {
    const jobRuntime = createJobRuntime()
    const module = getIntelligenceModule(jobRuntime, platformHooks())

    expect(module.zeroXRouterCalendarEvidenceAdmission.listDescriptors().map((item) => item.descriptorId)).toEqual([
      'macro-calendar-0xrouter-economic-data',
      'macro-calendar-0xrouter-financial-events',
      'macro-calendar-0xrouter-central-bank-activities'
    ])
    expect(jobRuntime.listRuns().filter((run) => run.handlerId.includes('calendar'))).toEqual([])
  })

  it('uses the product-owned ETF SQLite state path', async () => {
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'intelligence-source-profiles.json'), JSON.stringify([{
      profileId: '0xrouter-profile', sourceId: '0xrouter-aggregate-provider', enabled: true,
      credentialRef: '0xrouter-aggregate-provider-credentials', collectionPreset: 'balanced',
      scopePolicy: 'all', rawArchiveEnabled: false, retentionMode: 'balanced', autoReplayAfterParserUpgrade: false,
      updatedAt: '2026-08-31T00:00:00.000Z'
    }]), 'utf8')
    const module = getIntelligenceModule(createJobRuntime(), platformHooks())
    expect(module).toBeDefined()
    await expect(access(join(dataDir, 'etf-current-state.sqlite'))).resolves.toBeUndefined()
  })

  it('recovers a persisted generic fear-greed raw record through the registered product normalize job', async () => {
    const dataDir = await writePersistedFearGreedRawRecord({ processingState: 'received' })
    await writeFile(join(dataDir, 'intelligence-pipeline-state.json'), JSON.stringify({
      items: [], clusters: [], revisions: [], assessments: [], sentimentSignals: [], sentimentAggregates: [], metricEvents: [], impacts: [], updatedAt: '2026-08-19T00:00:00.000Z'
    }), 'utf8')
    const jobRuntime = createJobRuntime()
    const module = getIntelligenceModule(jobRuntime, platformHooks())

    expect(module.pipeline.listMetricEvents()).toHaveLength(0)
    await vi.waitFor(() => {
      expect(module.rawRecordStore.getRawRecord('raw-1')?.processingState).toBe('normalized')
      expect(module.pipeline.listMetricEvents()).toHaveLength(1)
    })
    const recoveryRuns = jobRuntime.listRuns({ handlerId: INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB })
    // 默认开启的源会让 source runtime 在启动时也排一轮 normalize，它可能还在排队/运行中，所以
    // 既不能锁死「恰好一条」，也不能依赖某一时刻的 run 状态。要守的是：启动恢复那一轮确实被排过
    // （owner/productId/payload 都对得上），并且同一条记录没有被处理两次（下面只断言一条指标）。
    expect(recoveryRuns).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: 'product', productId: 'market-intelligence', payload: {} })
    ]))
    await expect(module.publicQueryService.queryFearGreedSnapshot({ asOf: '2024-06-29T12:00:00.000Z' })).resolves.toMatchObject({
      state: 'available', score: 22
    })
  })

  it('recovers generic parsed records but does not replay normalized records', async () => {
    await writePersistedFearGreedRawRecords([
      persistedFearGreedRawRecord('raw-1', 'parsed'),
      persistedFearGreedRawRecord('raw-2', 'normalized')
    ])
    const module = getIntelligenceModule(createJobRuntime(), platformHooks())

    await vi.waitFor(() => {
      expect(module.rawRecordStore.getRawRecord('raw-1')?.processingState).toBe('normalized')
      expect(module.pipeline.listMetricEvents()).toHaveLength(1)
    })
    expect(module.rawRecordStore.getRawRecord('raw-2')?.processingState).toBe('normalized')
  })

  it('completes pending raw recovery before scheduling initial source collection', async () => {
    await writePersistedFearGreedRawRecord({ processingState: 'received' })
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    await writeFile(join(dataDir, 'intelligence-source-profiles.json'), JSON.stringify([{
      profileId: 'alternative-profile', sourceId: 'alternative-fear-greed', enabled: true,
      collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: false,
      retentionMode: 'balanced', autoReplayAfterParserUpgrade: false, updatedAt: '2026-08-24T03:20:00.000Z'
    }]), 'utf8')
    const jobRuntime = createJobRuntime()
    const releaseNormalize = deferred<void>()
    const normalizeEntered = deferred<void>()
    const registerHandler = jobRuntime.registerHandler.bind(jobRuntime)
    vi.spyOn(jobRuntime, 'registerHandler').mockImplementation((handlerId, handler) => {
      registerHandler(handlerId, handlerId === INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB
        ? async (payload, context) => {
            normalizeEntered.resolve()
            await releaseNormalize.promise
            await handler(payload, context)
          }
        : handler)
    })

    const module = getIntelligenceModule(jobRuntime, platformHooks())

    await normalizeEntered.promise
    expect(jobRuntime.listRuns({ definitionId: intelligenceCollectJobId('alternative-fear-greed') })).toHaveLength(0)

    releaseNormalize.resolve()
    await vi.waitFor(() => {
      expect(module.rawRecordStore.getRawRecord('raw-1')?.processingState).toBe('normalized')
      expect(jobRuntime.listRuns({ definitionId: intelligenceCollectJobId('alternative-fear-greed') })).toHaveLength(1)
    })
    const sourceRun = jobRuntime.listRuns({ definitionId: intelligenceCollectJobId('alternative-fear-greed') })[0]
    await vi.waitFor(() => {
      expect(jobRuntime.getRun(sourceRun!.id)?.status).toMatch(/completed|failed|cancelled/)
    })
  })

  it('continues source startup after bounded pending raw recovery observation expires', async () => {
    await writePersistedFearGreedRawRecord({ processingState: 'received' })
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    await writeFile(join(dataDir, 'intelligence-source-profiles.json'), JSON.stringify([{
      profileId: 'alternative-profile', sourceId: 'alternative-fear-greed', enabled: true,
      collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: false,
      retentionMode: 'balanced', autoReplayAfterParserUpgrade: false, updatedAt: '2026-08-24T03:20:00.000Z'
    }]), 'utf8')
    vi.useFakeTimers()
    try {
      const jobRuntime = createJobRuntime()
      const normalizeEntered = deferred<void>()
      const registerHandler = jobRuntime.registerHandler.bind(jobRuntime)
      vi.spyOn(jobRuntime, 'registerHandler').mockImplementation((handlerId, handler) => {
        registerHandler(handlerId, handlerId === INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB
          ? async () => {
              normalizeEntered.resolve()
              await new Promise<void>(() => undefined)
            }
          : handler)
      })

      const module = getIntelligenceModule(jobRuntime, platformHooks())

      await normalizeEntered.promise
      await vi.advanceTimersByTimeAsync(60_000)

      await vi.waitFor(() => {
        expect(jobRuntime.listRuns({ definitionId: intelligenceCollectJobId('alternative-fear-greed') })).toHaveLength(1)
      })
      expect(module.rawRecordStore.getRawRecord('raw-1')?.processingState).toBe('received')
      jobRuntime.stopAll()
    } finally {
      vi.useRealTimers()
    }
  })

  it('continues source startup when pending raw recovery fails without changing the raw record state', async () => {
    await writePersistedFearGreedRawRecord({ processingState: 'received' })
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    await writeFile(join(dataDir, 'intelligence-source-profiles.json'), JSON.stringify([{
      profileId: 'alternative-profile', sourceId: 'alternative-fear-greed', enabled: true,
      collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: false,
      retentionMode: 'balanced', autoReplayAfterParserUpgrade: false, updatedAt: '2026-08-24T03:20:00.000Z'
    }]), 'utf8')
    const jobRuntime = createJobRuntime()
    const registerHandler = jobRuntime.registerHandler.bind(jobRuntime)
    vi.spyOn(jobRuntime, 'registerHandler').mockImplementation((handlerId, handler) => {
      registerHandler(handlerId, handlerId === INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB
        ? async () => {
            throw new Error('recovery handler failed')
          }
        : handler)
    })

    const module = getIntelligenceModule(jobRuntime, platformHooks())

    await vi.waitFor(() => {
      expect(jobRuntime.listRuns({ definitionId: intelligenceCollectJobId('alternative-fear-greed') })).toHaveLength(1)
      expect(jobRuntime.listRuns({ handlerId: INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB })[0]?.status).toBe('failed')
    })
    expect(module.rawRecordStore.getRawRecord('raw-1')?.processingState).toBe('received')
  })

  it('does not let recovery enqueue failure block saved source runtime recovery', async () => {
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'intelligence-source-profiles.json'), JSON.stringify([{
      profileId: 'alternative-profile', sourceId: 'alternative-fear-greed', enabled: true,
      collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: false,
      retentionMode: 'balanced', autoReplayAfterParserUpgrade: false, updatedAt: '2026-08-19T00:00:00.000Z'
    }]), 'utf8')
    const jobRuntime = createJobRuntime()
    const enqueueDefinition = vi.spyOn(jobRuntime, 'enqueueDefinition')
    enqueueDefinition.mockRejectedValueOnce(new Error('startup enqueue failed'))

    getIntelligenceModule(jobRuntime, platformHooks())

    await vi.waitFor(() => {
      expect(jobRuntime.listRuns({ definitionId: intelligenceCollectJobId('alternative-fear-greed') })).toHaveLength(1)
    })
    expect(enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({
      owner: 'product', productId: 'market-intelligence', handlerId: INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
      trigger: { kind: 'startup' }, payload: {}
    }))
  })

  it('registers handlers before startup recovery restores a persisted capital schedule', async () => {
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'intelligence-source-profiles.json'), JSON.stringify([{
      profileId: 'defillama-stablecoins-profile', sourceId: 'defillama-stablecoins', enabled: true,
      collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: false,
      retentionMode: 'balanced', autoReplayAfterParserUpgrade: false, updatedAt: '2026-08-19T00:00:00.000Z'
    }]), 'utf8')
    const platformFetch = vi.fn(async (endpoint: string) => new Response(JSON.stringify(endpoint.includes('stablecoincharts') ? moduleHistoryPayload() : { peggedAssets: [
      { id: '1', symbol: 'USDT', pegType: 'peggedUSD', pegMechanism: 'fiat-backed', circulating: { peggedUSD: 200 }, circulatingPrevDay: { peggedUSD: 190 }, circulatingPrevWeek: { peggedUSD: 190 }, circulatingPrevMonth: { peggedUSD: 180 } },
      { id: '2', symbol: 'USDC', pegType: 'peggedUSD', pegMechanism: 'fiat-backed', circulating: { peggedUSD: 110 }, circulatingPrevDay: { peggedUSD: 110 }, circulatingPrevWeek: { peggedUSD: 110 }, circulatingPrevMonth: { peggedUSD: 100 } }
    ] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const jobRuntime = createJobRuntime()

    getIntelligenceModule(jobRuntime, platformHooks(platformFetch))

    await vi.waitFor(() => {
      expect(jobRuntime.listRuns({ definitionId: intelligenceCollectJobId('defillama-stablecoins') })).toHaveLength(1)
    })
    // 按端点各数一次，不数总数、也不按「含 stablecoin」过滤（架构师 2026-11-27）：这条测的是
    // 「资本存量那一路被恢复并真的取数」。裸总数会随任何一个源的默认值变化再红一次，红了也说不清是谁多打的
    // ——2026-11-26 起免钥匙的默认源启动就采，同一个夹具里 binance 的 funding / OI 两路本来也会打 4 次。
    // 两条端点都必须真的被请求、且各只一次：同一条被采两次是启动/排期重复注册，属真缺陷。
    const fetchedEndpoints = () => platformFetch.mock.calls.map((call) => String(call[0]))
    const requestCount = (endpoint: string) => fetchedEndpoints().filter((called) => called === endpoint).length
    await vi.waitFor(() => {
      expect({
        stablecoins: requestCount('https://stablecoins.llama.fi/stablecoins'),
        stablecoinHistory: requestCount('https://stablecoins.llama.fi/stablecoincharts/all')
      }).toEqual({ stablecoins: 1, stablecoinHistory: 1 })
    })
  })

  it('uses the bootstrap-injected platform fetch for the enabled capital collector', async () => {
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'intelligence-source-profiles.json'), JSON.stringify([{
      profileId: 'defillama-stablecoins-profile', sourceId: 'defillama-stablecoins', enabled: true,
      collectionPreset: 'manual', scopePolicy: 'all', rawArchiveEnabled: false,
      retentionMode: 'balanced', autoReplayAfterParserUpgrade: false, updatedAt: '2026-08-18T00:00:00.000Z'
    }]), 'utf8')
    const platformFetch = vi.fn(async (endpoint: string) => new Response(JSON.stringify(endpoint.includes('stablecoincharts') ? moduleHistoryPayload() : { peggedAssets: [
      { id: '1', symbol: 'USDT', pegType: 'peggedUSD', pegMechanism: 'fiat-backed', circulating: { peggedUSD: 200 }, circulatingPrevDay: { peggedUSD: 190 }, circulatingPrevWeek: { peggedUSD: 190 }, circulatingPrevMonth: { peggedUSD: 180 } },
      { id: '2', symbol: 'USDC', pegType: 'peggedUSD', pegMechanism: 'fiat-backed', circulating: { peggedUSD: 110 }, circulatingPrevDay: { peggedUSD: 110 }, circulatingPrevWeek: { peggedUSD: 110 }, circulatingPrevMonth: { peggedUSD: 100 } }
    ] }), {
      status: 200, headers: { 'content-type': 'application/json' }
    }))
    const module = getIntelligenceModule(createJobRuntime(), platformHooks(platformFetch))

    // 刷新结果自 `4d2238821`（2026-12-04）起带诊断字段（`verifiedAt` / `lastDays` / `drift`），
    // 契约是有意扩的：这里只钉状态，别把「多了诊断」当成行为变了。
    await expect(module.capitalConditions.refresh()).resolves.toMatchObject({ state: 'updated' })
    expect(platformFetch).toHaveBeenCalledTimes(2)
  })

  it('migrates legacy inline calendar evidence before exposing the one archive owner', async () => {
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    const body = '<html>official calendar</html>'
    const payloadHash = createHash('sha256').update(body, 'utf8').digest('hex')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'intelligence-raw-records.json'), JSON.stringify({
      sequence: 1,
      records: [{
        rawRecordId: 'raw-1', sourceId: 'macro-calendar-fed-schedule', runId: 'run-1',
        sourceUrl: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
        detectedAt: '2026-08-12T00:00:00.000Z', payloadFormat: 'html', payloadRefType: 'inline',
        payloadBody: body, payloadSizeBytes: Buffer.byteLength(body), payloadHash,
        sourceDedupeKey: payloadHash, processingOwner: 'macro-calendar', processingState: 'received',
        parserVersion: 'test-v1', storageTier: 'hot', archiveStatus: 'none'
      }]
    }), 'utf8')

    const module = getIntelligenceModule(createJobRuntime(), platformHooks())
    const record = module.rawRecordStore.getRawRecord('raw-1')!

    expect(module.macroCalendarEvidenceReady).toBe(true)
    expect(module.macroCalendarEvidenceArchive.readBody(record)).toBe(body)
    expect(record).toMatchObject({ payloadRefType: 'file', payloadBody: undefined, archiveStatus: 'archived' })
    expect(JSON.parse(await readFile(join(dataDir, 'intelligence-raw-records.json'), 'utf8')).records[0]).not.toHaveProperty('payloadBody')
  })

  it('keeps unrelated intelligence available and preserves inline evidence when migration is unavailable', async () => {
    const dataDir = join(testUserData, 'products', 'market-intelligence')
    const body = '<html>only calendar copy</html>'
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'intelligence-raw-records.json'), JSON.stringify({
      sequence: 1,
      records: [{
        rawRecordId: 'raw-1', sourceId: 'macro-calendar-fed-schedule', runId: 'run-1',
        sourceUrl: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
        detectedAt: '2026-08-12T00:00:00.000Z', payloadFormat: 'html', payloadRefType: 'inline',
        payloadBody: body, payloadSizeBytes: Buffer.byteLength(body), payloadHash: 'mismatched-hash',
        sourceDedupeKey: 'mismatched-hash', processingOwner: 'macro-calendar', processingState: 'received',
        parserVersion: 'test-v1', storageTier: 'hot', archiveStatus: 'none'
      }]
    }), 'utf8')

    const module = getIntelligenceModule(createJobRuntime(), platformHooks())

    expect(module.macroCalendarEvidenceReady).toBe(false)
    expect(module.rawRecordStore.getRawRecord('raw-1')?.payloadBody).toBe(body)
    expect(module.pipeline).toBeTruthy()
  })

  it('exposes the deterministic daily-brief core-fact ensure service', () => {
    const module = getIntelligenceModule(createJobRuntime(), platformHooks())

    expect(typeof module.dailyBriefFactEnsure.ensure).toBe('function')
  })
})

async function writePersistedFearGreedRawRecord(input: { processingState: 'received' | 'parsed' | 'normalized' }): Promise<string> {
  return writePersistedFearGreedRawRecords([persistedFearGreedRawRecord('raw-1', input.processingState)])
}

async function writePersistedFearGreedRawRecords(records: object[]): Promise<string> {
  const dataDir = join(testUserData, 'products', 'market-intelligence')
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(dataDir, 'intelligence-raw-records.json'), JSON.stringify({ sequence: records.length, records }), 'utf8')
  return dataDir
}

function persistedFearGreedRawRecord(rawRecordId: string, processingState: 'received' | 'parsed' | 'normalized') {
  return {
    rawRecordId,
    sourceId: 'alternative-fear-greed',
    runId: `interrupted-${rawRecordId}`,
    detectedAt: '2024-06-29T00:00:00.000Z',
    payloadFormat: 'json',
    payloadRefType: 'inline',
    payloadBody: '{"name":"Fear and Greed Index","data":[{"value":"22","value_classification":"Extreme Fear","timestamp":"1719619200"}]}',
    payloadHash: `fixture-hash-${rawRecordId}`,
    sourceDedupeKey: `fixture-dedupe-${rawRecordId}`,
    processingOwner: 'generic-intelligence',
    processingState,
    parserVersion: 'metric-rest-api-v1',
    storageTier: 'hot',
    archiveStatus: 'none'
  }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve
  })
  return { promise, resolve }
}

describe('a repeat call cannot silently rebind a singleton hook', () => {
  // 守卫覆盖三个字段，但今天只有 `platformFetch` 在生产调用里被注入；另外两个（eventBusRuntime /
  // createPlatformWebSocket）要拿到可用的实例才能构造模块，用一个占位对象会在构造期炸掉，测的就不是守卫
  // 而是模块初始化。所以这里只测可达的那一个，不为凑覆盖率造一个假对象。
  it('names platformFetch when a second call supplies a different reference', () => {
    const jobRuntime = createJobRuntime()
    getIntelligenceModule(jobRuntime, platformHooks())

    // A different fetch reference is the whole point; the zone is a per-call closure and is not one of
    // the singleton fields, so building it through the same helper cannot mask the rebind.
    const otherFetch: CapitalConditionsPlatformFetch = () => Promise.reject(new Error('other'))
    expect(() => getIntelligenceModule(jobRuntime, platformHooks(otherFetch)))
      .toThrow('intelligence-module-hooks-already-bound: platformFetch')
  })

  // 重复调用本身必须仍然合法：同一份 hooks 再来一次、以及完全不传 hooks，都要拿回同一个实例。
  it('accepts a repeat of the same hooks and a call that omits them', () => {
    const jobRuntime = createJobRuntime()
    const hooks = platformHooks()
    const first = getIntelligenceModule(jobRuntime, hooks)

    expect(getIntelligenceModule(jobRuntime, platformHooks())).toBe(first)
    expect(getIntelligenceModule(jobRuntime)).toBe(first)
  })
})
