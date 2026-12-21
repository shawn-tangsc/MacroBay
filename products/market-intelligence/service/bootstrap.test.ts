import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({
  app: {
    getPath: () => join(tmpdir(), 'market-intelligence-bootstrap-test')
  },
  net: {
    fetch: vi.fn(async () => new Response('{}', { status: 200 }))
  }
}))

import { createJobRuntime } from '@platform/jobs'
import { createEventBusRuntime } from '@platform/message-bus'
import { createProductIpcRegistry } from '@platform/desktop/ipc/productIpcRegistry'

import { getBlsApiCompatibilityProbe, registerServices } from './bootstrap'
import type { ProductBootstrapDependencies } from './bootstrap'
import { getIntelligenceModule, resetIntelligenceModuleForTests } from './intelligence/intelligenceModule'
import { getModulePlatformHooks } from './intelligence/intelligenceModuleEnvironment'
import { marketIntelligenceProductManifest } from '../product.manifest'
import { MACRO_ECONOMIC_CALENDAR_IPC_METHODS } from '@capabilities/event-watch'
import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../contracts/intelligencePublicQueryMethods'
import { DASHBOARD_SOURCE_CONNECTION_IPC_METHOD } from '@capabilities/data-sources'
import { configureDataSourcesRuntime, SOURCE_REGISTRY_READ_PORT } from '@capabilities/data-sources'
import { calendarOfficialFeedsProjectionPort } from '@capabilities/event-watch'
import { providerSourceItems, sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'
import { capabilityAssembly } from '@capabilities/generated/capabilityAssembly'
import { marketCalendarPublicPolicy } from '@capabilities/event-watch'
import { crossAssetMethods } from '@capabilities/market-watch/browser'
import * as crossAssetStorage from '@capabilities/market-watch'

/**
 * 这个文件的每个用例都要一整套端口。`getTimeZone` 是**必填**的（排程与日界都据它），
 * 而早先这些夹具是逐个手写的对象——加了这个必填项之后 15 处一起失真。
 * 默认值集中在这一处，需要别的时区的用例显式传自己的 `getTimeZone` 覆盖。
 */
const bootServices = (
  deps: Omit<ProductBootstrapDependencies, 'getTimeZone'> & Partial<Pick<ProductBootstrapDependencies, 'getTimeZone'>>
): void => {
  configureDataSourcesRuntime(undefined)
  configureDataSourcesRuntime({
    productId: 'market-intelligence',
    dataDir: join(tmpdir(), 'market-intelligence-bootstrap-test', 'products', 'market-intelligence'),
    ipc: { register: deps.register },
    readPorts: Object.freeze({
      get: <T = unknown>(capabilityId: string): T | undefined => (
        capabilityId === SOURCE_REGISTRY_READ_PORT
          ? { sourceCatalogEntries, providerSourceItems } as T
          : capabilityId === 'event-watch'
            ? { calendarOfficialFeeds: calendarOfficialFeedsProjectionPort() } as T
            : undefined
      )
    })
  })
  registerServices({ getTimeZone: () => 'Asia/Shanghai', ...deps })
}

/**
 * 统一装配已接管的通道：产品 bootstrap 不再注册它们，平台装配按各自 manifest 注册。
 * data-sources 例外——本文件 `bootServices` 在调 `registerServices` 前已配置它自己的 IPC；
 * we-media 的 postRunSource 目前未写 manifest `ipc`，这里显式补上。
 */
const PLATFORM_OWNED_METHODS = new Set<string>([
  ...['derivatives', 'funds-ledger', 'intelligence'].flatMap((capabilityId) => {
    const entry = capabilityAssembly.find((candidate) => candidate.capabilityId === capabilityId) as
      | Readonly<{ ipcChannels?: readonly string[] }>
      | undefined
    return entry?.ipcChannels ?? []
  }),
  'intelligence.postRunSource'
])

const productOwnedServiceRoutes = (): readonly string[] =>
  marketIntelligenceProductManifest.serviceRoutes
    .map(({ method }) => method)
    .filter((method) => !PLATFORM_OWNED_METHODS.has(method))

beforeEach(() => {
  // Each test bootstraps the product once, with its own platform fetch. The module is a process
  // singleton that binds its hooks on the first build, so a test that reuses the previous test's
  // module would be testing hooks it never injected.
  resetIntelligenceModuleForTests()
})

beforeAll(() => {
  // Bootstrap intentionally logs diagnostic markers. A late marker can race the worker
  // teardown, so keep the console channel quiet for this file.
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})


/**
 * 清掉本套用例共用的临时目录。
 *
 * 2026-12-02 全量红两次，同一个形状：
 * 1. 第一次是 `rmSync` 直接调用撞 ENOTEMPTY——bootstrap 起了一批**异步写盘**（原子写先落 `.tmp`
 *    再 rename），用例结束时它们还在写，删目录的瞬间正好有新文件冒出来。`maxRetries` 让它重试
 *    而不是立刻抛；重试完仍非空照样抛，不吞错。
 * 2. 第二次（同一天、全量高负载下）重试也用尽：**根本原因是顺序**——目录里还有活跃的写者。
 *    所以删除之前先把这个进程单例的产品模块停掉（停掉服务、放掉写入方），再删；`maxRetries`
 *    留作兜底，不再当主判据。
 */
function resetTempDir(): void {
  resetIntelligenceModuleForTests()
  rmSync(join(tmpdir(), 'market-intelligence-bootstrap-test'), {
    recursive: true,
    force: true,
    // 有界重试：单次 50ms × 60 次 = 3 秒。写者最长能拖这么久的情况没见过，但**重试完仍非空
    // 照样抛**，不吞错——这里放宽的只是等待时间，不是判据。
    maxRetries: 60,
    retryDelay: 50
  })
}

describe('market-intelligence product bootstrap', () => {
  it('isolates a cross-asset database open failure without losing the existing product routes', async () => {
    const open = vi.spyOn(crossAssetStorage, 'createCrossAssetStore').mockImplementationOnce(() => { throw Error('private filesystem error') })
    const registry = createProductIpcRegistry()
    const disposers: (() => Promise<void> | void)[] = []
    try {
      expect(() => bootServices({ register: registry.register, jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(),
        registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), platformFetch: vi.fn(),
        registerProductDisposer: handler => { disposers.push(handler); return () => undefined } })).not.toThrow()
      const methods = registry.seal().map(item => item.method)
      expect(methods).toContain(marketCalendarPublicPolicy.methods.query)
      expect(await registry.invoke('market-intelligence', crossAssetMethods.query, { range: '1h' })).toEqual({ state: 'unavailable' })
    } finally { open.mockRestore(); for (const dispose of disposers) await dispose() }
  })
  it('serves the schedule from the period list, with no generation block left in settings', async () => {
    // The old check read the reader's zone out of the settings view's `generation` block. That block
    // is gone: the schedule is its own store now, and the settings view must not carry a second copy
    // of it. The reader's zone is decided where a stored wall-clock time is read, so a period has no
    // zone of its own to be silently wrong about.
    resetTempDir()
    const registry = createProductIpcRegistry()
    bootServices({ register: registry.register, jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), platformFetch: vi.fn(),
      getTimeZone: () => 'Asia/Shanghai' })
    try {
      registry.seal()
      const view = await registry.invoke('market-intelligence', 'intelligence.dailyBriefing.getSettings', {}) as Record<string, unknown>
      expect('generation' in view).toBe(false)
      const periods = await registry.invoke('market-intelligence', 'intelligence.dailyBriefing.listPeriods', { locale: 'zh-CN' }) as
        readonly Readonly<Record<string, unknown>>[]
      expect(periods[0]).toMatchObject({ id: 'default', generationTime: '07:00', windowHours: 24 })
      expect('generationTimeZone' in periods[0]!).toBe(false)
    } finally {
      // 模块没有 dispose（历史上那行是可选的空调用）；清场用既有的测试重置入口。
      resetIntelligenceModuleForTests()
    }
  })

  /**
   * **平台的只读检索必须透传进模块 hooks**（2026-12-10 真因）：以前只转了「供应商就绪」这一个判断，
   * `searchWeb` 一次都没进来，`releaseSearchAccessFromHooks` 永远走「宿主没给口子」，
   * 丑牛取证每一条都记 `no-means`、一个检索请求都没发（attempt.elapsed_ms 0~1ms）。
   * 红证：去掉 bootstrap 里那一行 spread → 第一半红（`expect(hooks.searchWeb).toBe(searchWeb)`）。
   */
  it('passes the platform searchWeb into the module hooks, and leaves the key out when deps has none', () => {
    resetTempDir()
    const searchWeb = vi.fn(async () => ({ results: [] }))
    bootServices({ register: vi.fn(), jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), platformFetch: vi.fn(),
      searchWeb, getTimeZone: () => 'Asia/Shanghai' })
    try {
      expect(getModulePlatformHooks()?.searchWeb).toBe(searchWeb)
    } finally { resetIntelligenceModuleForTests() }

    resetTempDir()
    bootServices({ register: vi.fn(), jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), platformFetch: vi.fn(),
      getTimeZone: () => 'Asia/Shanghai' })
    try {
      // 没给就不带这个键（不要写 undefined 键）。
      expect(getModulePlatformHooks() === undefined || !('searchWeb' in (getModulePlatformHooks()!))).toBe(true)
    } finally { resetIntelligenceModuleForTests() }
  })

  it('registers all cross-asset methods without network startup and keeps queries read-only', async () => {
    const registry = createProductIpcRegistry()
    const fetch = vi.fn()
    const dispose: (() => Promise<void> | void)[] = []
    bootServices({ register: registry.register, jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), platformFetch: fetch,
      getNetworkSettings: async () => ({ proxyMode: 'none', proxyUrl: '', proxyBypassRules: '' }),
      registerProductDisposer: handler => { dispose.push(handler); return () => undefined } })
    try {
      const methods = registry.seal().map(item => item.method)
      expect(methods).toEqual(expect.arrayContaining(Object.values(crossAssetMethods)))
      expect(marketIntelligenceProductManifest.serviceRoutes.map(item => item.method)).toEqual(expect.arrayContaining(Object.values(crossAssetMethods)))
      const snapshot = await registry.invoke('market-intelligence', crossAssetMethods.query, { range: '1h' })
      expect(snapshot).toMatchObject({ mode: 'current', range: '1h' })
      expect(fetch).not.toHaveBeenCalled()
    } finally { for (const handler of dispose) await handler() }
  })
  it('registers manual market query and refresh without issuing a startup market request', () => {
    const fetch = vi.fn()
    const methods: string[] = []
    bootServices({ register: (_id, method) => methods.push(method), jobRuntime: createJobRuntime(),
      eventBusRuntime: createEventBusRuntime(), registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), platformFetch: fetch })
    expect(methods).toContain(marketCalendarPublicPolicy.methods.refresh)
    expect(methods).toContain(marketCalendarPublicPolicy.methods.query)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('declares manual market methods in the sealed product baseline', () => {
    const registry = createProductIpcRegistry()
    for (const { method } of marketIntelligenceProductManifest.serviceRoutes) registry.register('market-intelligence', method, () => undefined)
    for (const method of Object.values(marketCalendarPublicPolicy.methods)) {
      if (!marketIntelligenceProductManifest.serviceRoutes.some(route => route.method === method)) registry.register('market-intelligence', method, () => undefined)
    }
    expect(() => registry.seal(marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => ({
      productId: 'market-intelligence', method
    })))).not.toThrow()
  })
  it('initializes the private BLS compatibility probe without fetching or registering a public route', () => {
    const fetch = vi.fn()
    const registeredMethods: string[] = []

    bootServices({
      register: (_productId, method) => registeredMethods.push(method),
      jobRuntime: createJobRuntime(),
      eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(),
      registerProductCache: vi.fn(),
      platformFetch: fetch
    })

    expect(getBlsApiCompatibilityProbe()).toBeDefined()
    expect(fetch).not.toHaveBeenCalled()
    expect(registeredMethods).not.toContain('intelligence.bls.compatibility.probe')
    expect(marketIntelligenceProductManifest.serviceRoutes).not.toContainEqual({ method: 'intelligence.bls.compatibility.probe' })
  })
  it('prepares the sealed BLS refresh route without invoking injected fetch at startup', () => {
    const fetch = vi.fn()
    const registeredMethods: string[] = []
    bootServices({ register: (_id, method) => registeredMethods.push(method), jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(), registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), platformFetch: fetch })
    expect(registeredMethods).toContain(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshBlsEmploymentRelease)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('registers product-owned translation cache through the platform cache seam', () => {
    const register = vi.fn()
    const registerProductAgentToolHandler = vi.fn()
    const registerProductCache = vi.fn()

    bootServices({
      // The module no longer falls back to the global fetch: the composition root must inject one.
      platformFetch: vi.fn(),
      register,
      jobRuntime: createJobRuntime(),
      eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler,
      registerProductCache,
      secretVault: vault()
    })

    expect(registerProductCache).toHaveBeenCalledWith(
      'market-intelligence',
      expect.objectContaining({
        cacheId: 'market-intelligence.translation-records',
        clearable: true,
        compactable: true
      })
    )
  })

  it('reports a compaction as the bytes it freed, not the size of the whole cache', async () => {
    const registrations: Array<{
      cacheId: string
      provider: { compact: (input: { dryRun?: boolean }) => Promise<Record<string, unknown>> }
    }> = []
    bootServices({
      platformFetch: vi.fn(),
      register: vi.fn(),
      jobRuntime: createJobRuntime(),
      eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(),
      registerProductCache: (_productId, registration) => registrations.push(registration as never),
      secretVault: vault()
    })
    const provider = registrations.find(({ cacheId }) => cacheId === 'market-intelligence.translation-records')?.provider
    expect(provider).toBeDefined()

    const module = getIntelligenceModule(createJobRuntime())
    const twoMonthsAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString()
    const seeded = [
      {
        translationId: 'tr-expired',
        sourceType: 'item' as const,
        sourceId: 'item-expired',
        sourceHash: 'hash-expired',
        targetLocale: 'zh-CN' as const,
        status: 'translated' as const,
        promptVersion: 'v1',
        translatedAt: twoMonthsAgo,
        titleTranslated: 'x'.repeat(600)
      },
      {
        translationId: 'tr-not-required',
        sourceType: 'item' as const,
        sourceId: 'item-not-required',
        sourceHash: 'hash-not-required',
        targetLocale: 'zh-CN' as const,
        status: 'not-required' as const,
        promptVersion: 'v1'
      }
    ]
    await module.translationService.replaceRecords([])
    await module.translationService.replaceRecords(seeded)
    try {
      const before = await module.translationService.listRecords()
      const bytesBefore = Buffer.byteLength(JSON.stringify(before), 'utf8')

      const preview = await provider!.compact({ dryRun: true })
      expect(preview).toMatchObject({ dryRun: true, status: 'skipped', removedRecords: 2 })
      expect(await module.translationService.listRecords()).toEqual(before)

      const result = await provider!.compact({ dryRun: false })
      const after = await module.translationService.listRecords()
      const bytesAfter = Buffer.byteLength(JSON.stringify(after), 'utf8')

      expect(after).toEqual([])
      expect(result).toMatchObject({ operation: 'compact', dryRun: false, removedRecords: 2 })
      // The point of the assertion: the number is the measured difference, and it is strictly
      // smaller than the cache, which the old implementation reported wholesale.
      expect(result.removedBytes).toBe(bytesBefore - bytesAfter)
      expect(result.removedBytes).toBeLessThan(bytesBefore)
      expect(preview.removedBytes).toBe(result.removedBytes)
    } finally {
      await module.translationService.replaceRecords([])
    }
  })

  it('drops a product-owned schedule when the reader switches its source off, and puts it back on', async () => {
    resetTempDir()
    const jobRuntime = createJobRuntime()
    bootServices({
      platformFetch: vi.fn(),
      register: vi.fn(),
      jobRuntime,
      eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(),
      registerProductCache: vi.fn(),
      secretVault: vault()
    })
    const sources = getIntelligenceModule(jobRuntime).sourcesService
    const jobId = 'market-intelligence.collect-policy-path'
    try {
      // 免钥匙 + live + 被政策路径模块用到 → 默认开着，启动就该有这条排期。
      await vi.waitFor(() => expect(jobRuntime.listSchedules().map((definition) => definition.id)).toContain(jobId))

      // 产品自有作业的排期由 `onSourceEnabledChanged` 这条接线驱动（`sourceEnableListeners` →
      // `policyPathRuntime.sync`）。把接线拆掉，下面这句就会一直等到超时。
      await sources.setEnabled({ sourceId: 'policy-path-market', enabled: false })
      await vi.waitFor(() => expect(jobRuntime.listSchedules().map((definition) => definition.id)).not.toContain(jobId))

      await sources.setEnabled({ sourceId: 'policy-path-market', enabled: true })
      await vi.waitFor(() => expect(jobRuntime.listSchedules().map((definition) => definition.id)).toContain(jobId))
    } finally {
      resetTempDir()
      resetIntelligenceModuleForTests()
    }
  })

  it('registers the static product IPC baseline before the registry becomes active', () => {
    const registry = createProductIpcRegistry()

    bootServices({
      // The module no longer falls back to the global fetch: the composition root must inject one.
      platformFetch: vi.fn(),
      register: registry.register,
      jobRuntime: createJobRuntime(),
      eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(),
      registerProductCache: vi.fn(), secretVault: vault()
    })

    expect(() => registry.seal(
      productOwnedServiceRoutes().map((method) => ({
        productId: marketIntelligenceProductManifest.id,
        method
      }))
    )).not.toThrow()
  })

  it('declares the funding history query without retaining the superseded single-point funding route', () => {
    const registeredMethods: string[] = []
    bootServices({
      // The module no longer falls back to the global fetch: the composition root must inject one.
      platformFetch: vi.fn(),
      register: (_productId, method) => registeredMethods.push(method),
      jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), secretVault: vault()
    })

    expect(registeredMethods).toContain(INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot)
    expect(marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => method)).toContain(
      INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFearGreedSnapshot
    )
    expect(marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => method)).toContain(
      INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFundingRateHistory
    )
    expect(registeredMethods).not.toContain('intelligence.queryFundingRatePairSnapshot')
    expect(marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => method)).not.toContain(
      'intelligence.queryFundingRatePairSnapshot'
    )
  })

  it('declares and registers the sealed capital snapshot query without fetching at startup', () => {
    const fetch = vi.fn()
    const registeredMethods: string[] = []

    bootServices({
      register: (_productId, method) => registeredMethods.push(method),
      jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), platformFetch: fetch
    })

    expect(marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => method)).toContain(
      INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('registers the fixed macro-calendar job handler and a product disposer', () => {
    const registeredDisposers: Array<() => void> = []
    const registerProductDisposer = vi.fn((handler: () => void) => { registeredDisposers.push(handler); return () => undefined })

    bootServices({
      // The module no longer falls back to the global fetch: the composition root must inject one.
      platformFetch: vi.fn(),
      register: vi.fn(),
      jobRuntime: createJobRuntime(),
      eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(),
      registerProductCache: vi.fn(), secretVault: vault(),
      registerProductDisposer
    })

    expect(registerProductDisposer).toHaveBeenCalledOnce()
    expect(registeredDisposers[0]).not.toThrow()
  })

  it('declares and registers the calendar query and sealed official-value action IPC methods', () => {
    const registeredMethods: string[] = []

    bootServices({
      // The module no longer falls back to the global fetch: the composition root must inject one.
      platformFetch: vi.fn(),
      register: (_productId, method) => registeredMethods.push(method),
      jobRuntime: createJobRuntime(),
      eventBusRuntime: createEventBusRuntime(),
      registerProductAgentToolHandler: vi.fn(),
      registerProductCache: vi.fn()
    })

    const macroMethods = registeredMethods.filter((method) => method.startsWith('intelligence.macro.economicCalendar.'))
    const manifestMacroMethods = marketIntelligenceProductManifest.serviceRoutes
      .map(({ method }) => method)
      .filter((method) => method.startsWith('intelligence.macro.economicCalendar.'))
    expect(macroMethods).toEqual([
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.queryMonth,
      // 手动触发丑牛播报（用户 2026-12-04）：紧跟月查询注册。
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.pushUpcomingToPhone,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getEventDetail,
      // AI 解读（R36 #34）：读已有那一份、没有才生成一次；两条一起注册、一起封版。
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readEventInterpretation,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestEventInterpretation,
      // The reader's own release time: the editor's two writes, registered and declared together.
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.setReleaseTime,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.clearReleaseTime,
      // 人工录入：读者填的市场预期/公布值（2026-11-28）。注册顺序与 manifest 同源。
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.setManualValue,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.clearManualValue,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.previewManualBlsIcs,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshBlsEmploymentRelease,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshFedFomcDecision,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.syncBlsEmploymentSchedule,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderPageState,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.saveProviderProfile,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.runProviderNow,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderHealth,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderSchedule,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.testProviderConnection,
      // 丑牛补采三件（用户 2026-12-10）：注册顺序在末尾，manifest 同源。
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestCalendarBackfill,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readCalendarBackfillState,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readCalendarBackfillDayState,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestTodayBackfill
    ])
    expect(manifestMacroMethods).toEqual([
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getEventDetail,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderHealth,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderPageState,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderSchedule,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.previewManualBlsIcs,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.queryMonth,
      // 丑牛补采三件（用户 2026-12-10）：清单里紧跟月查询。
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readCalendarBackfillState,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readCalendarBackfillDayState,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestCalendarBackfill,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestTodayBackfill,
      // 手动触发丑牛播报（用户 2026-12-04）：与注册顺序同源，紧跟月查询。
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.pushUpcomingToPhone,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readEventInterpretation,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestEventInterpretation,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.setReleaseTime,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.clearReleaseTime,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.setManualValue,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.clearManualValue,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshBlsEmploymentRelease,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshFedFomcDecision,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.syncBlsEmploymentSchedule,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.runProviderNow,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.saveProviderProfile,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.testProviderConnection
    ])
  })

  it('declares and registers the fixed Fed and BEA provider settings IPC methods', () => {
    const registeredMethods: string[] = []
    bootServices({ register: (_productId, method) => registeredMethods.push(method), jobRuntime: createJobRuntime(), eventBusRuntime: createEventBusRuntime(), registerProductAgentToolHandler: vi.fn(), registerProductCache: vi.fn(), secretVault: vault(), platformFetch: vi.fn() })

    expect(registeredMethods).toEqual(expect.arrayContaining([
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderPageState,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.saveProviderProfile,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.runProviderNow,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderHealth,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderSchedule,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.testProviderConnection,
      DASHBOARD_SOURCE_CONNECTION_IPC_METHOD
    ]))
    expect(marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => method)).toEqual(expect.arrayContaining([
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderPageState,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.saveProviderProfile,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.runProviderNow,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderHealth,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderSchedule,
      MACRO_ECONOMIC_CALENDAR_IPC_METHODS.testProviderConnection,
      DASHBOARD_SOURCE_CONNECTION_IPC_METHOD
    ]))
  })
})

function vault() { return { put: vi.fn(), rotate: vi.fn(), delete: vi.fn(), has: vi.fn(async () => false) } as never }

describe('the period store has one instance', () => {
  it('bootstrap does not rebuild it from a file path', () => {
    // C15a: a second store over the same file had no migration gate, so a write from the settings
    // page could create a period file without the move's marker. The instance now comes from the
    // module; this guard fails if anyone puts the path back.
    const source = readFileSync(new URL('./bootstrap.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('daily-briefing-periods.json')
  })
})
