import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { capabilityRegistry } from '@capabilities/generated/capabilityRegistry'
import { capabilityAssembly } from '@capabilities/generated/capabilityAssembly'
import { productServiceRoutes } from '@products/generated/productServiceRoutes'
import '@products/generated/productRuntimeEntries'

vi.mock('electron', () => ({
  net: { fetch: vi.fn(async () => new Response('{}')) },
  app: { getPath: () => tmpdir() }
}))
import { runCapabilityAssembly } from './capabilityAssembly'
import { currentCapabilityQueryDispatch } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'
import { createDeferredAnalysisRepository, resetAnalysisRepositoryForTests } from '@platform/ai/analysis-run/store/analysisRepositoryRuntime'

describe('full capability assembly', () => {
  it('configures every enabled capability with the unified ports', async () => {
    resetAnalysisRepositoryForTests()
    const dir = mkdtempSync(join(tmpdir(), 'macrobay-assembly-'))
    const register = vi.fn()
    const jobRuntime = {
      registerHandler: vi.fn(), removeHandler: vi.fn(), setSchedule: vi.fn(), removeSchedule: vi.fn(), enqueueManual: vi.fn(),
      listRuns: vi.fn(() => []), listDefinitions: vi.fn(() => []), registerDefinition: vi.fn(), removeDefinition: vi.fn(),
      listScheduled: vi.fn(() => []), enqueueDefinition: vi.fn(async () => ({ id: 'run' })), start: vi.fn(), dispose: vi.fn()
    }
    const ports = {
      productId: 'crypto', dataDir: dir, now: () => new Date().toISOString(), newId: () => crypto.randomUUID(),
      log: vi.fn(), jobRuntime, workerRuntime: { start: vi.fn(), dispose: vi.fn() }, eventBusRuntime: { emit: vi.fn(), on: vi.fn(() => () => undefined) },
      ipc: { register, emit: vi.fn() },
      notifications: { submit: vi.fn(async () => ({ state: 'submitted' })), redeliverPush: vi.fn(), clearAlarmByIdentity: vi.fn() },
      platformFetch: vi.fn(async () => new Response('{}')), getNetworkSettings: async () => ({}),
      createPlatformWebSocket: () => class {}, getAppLanguage: async () => 'zh-CN' as const, getTimeZone: () => 'UTC',
      getProviderState: async () => ({ providers: [] }), secretVault: {}, webSearch: {}, webEvidence: undefined,
      structuredModelInvocation: { invoke: vi.fn(async () => ({})) }, analysisRepository: createDeferredAnalysisRepository(), workLog: {},
      readPorts: { get: () => undefined }, onSettingsCommitted: vi.fn(() => () => undefined),
      registerCache: vi.fn(), registerDisposer: vi.fn(() => () => undefined)
    } as never
    const enabled = capabilityAssembly.map((entry: { capabilityId: string }) => entry.capabilityId)
    expect(enabled).toContain('intelligence')
    const serviceRoutes = Object.keys(productServiceRoutes)
    await runCapabilityAssembly({
      enabledCapabilities: enabled,
      ports,
      productId: 'crypto',
      serviceRoutes
    })
    expect(currentCapabilityQueryDispatch()).toBeDefined()
    const expected = Object.entries(productServiceRoutes)
      .map(([method, productId]) => `${productId}:${method}`)
    // R52 B1 起午马新增 12 条 retrospect.* 路由（148 → 160）；S1 发帖两列新增 weMedia.postBoardList（160 → 161）；
    // R52 N48 出口 IP 新增 retrospect.getEgressIp（161 → 162）；S2 候选池新增 weMedia.candidateBoard /
    // weMedia.candidateDetail（162 → 164）；R52 B2 持仓读口新增 retrospect.getPortfolioSnapshot（164 → 165）；
    // R52 B3-3a 交易读口新增 retrospect.listTrades / retrospect.getTradeDetail（165 → 167）。
    // HEAD 现有 166 条（其他线在途新增 1 条未同步到旧断言 165）+ 本笔交易读口 2 条 = 168。
    // 2026-12-26 §9.34：成稿/发送新增 weMedia.sendPostToChannels（+1）；同时 HEAD 已有 14 条别线路由漂移
    // 未同步到本断言（实际 182），本收尾一并对齐到实测 183。
    // 2026-12-26 行情 K 线模块新增 intelligence.kline.query / intelligence.kline.drawings（+2）。
    // 2026-12-27 酉鸡读模型新增 roosterAnalysis.today.query / revision.query / records.query / refresh.request（+4）。
    // 2026-12-27 情报 X 博主白名单新增 intelligence.getXBloggerWhitelist / saveXBloggerWhitelist /
    // resolveXBloggerAccount（+3）。
    expect(expected).toHaveLength(192)
    const registered = register.mock.calls.map(([productId, method]) => `${productId}:${method}`)
    expect(new Set(registered).size).toBe(registered.length)
    expect(registered.sort()).toEqual(expected.sort())
  })
})
