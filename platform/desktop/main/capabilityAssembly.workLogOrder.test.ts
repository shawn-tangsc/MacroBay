/**
 * §9.42：平台运行时（含 workLogStore）必须尽早建出来——后面的能力（发帖线重启孤儿清扫）
 * configure 时 workLog 要已经能读，否则延迟代理抛 work-log-store-unavailable 被吞，
 * 通用启动对账会把 postgen 孤儿单写成 stopped/startup-reconciled-unknown。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createDeferredAnalysisRepository, createDeferredWorkLog, resetAnalysisRepositoryForTests } from '@platform/ai/analysis-run/store/analysisRepositoryRuntime'
import { registerPlatformAnalysisRuntimeFactory, resetPlatformAnalysisRuntimeForTests } from './analysisRuntimeAssembly'
import { createCapabilityAssembly } from './capabilityAssembly'

afterEach(() => {
  registerPlatformAnalysisRuntimeFactory(undefined)
  resetPlatformAnalysisRuntimeForTests()
  resetAnalysisRepositoryForTests()
})

describe('§9.42 能力装配：workLogStore 先于后续能力 configure 就绪', () => {
  it('前一个能力 configure 完成后平台运行时即可建；后一个能力 configure 能读到 workLog（不抛 unavailable）', async () => {
    let intelReady = false
    const listed = vi.fn(() => ({ items: [] }))
    registerPlatformAnalysisRuntimeFactory(() => {
      if (!intelReady) return undefined
      return {
        runtime: {},
        repository: { workLogStore: { list: listed, detail: () => ({ items: [] }), appendWorkLog: vi.fn(), statusSummary: vi.fn() } }
      }
    })
    const configured: string[] = []
    const assembly = createCapabilityAssembly(
      [
        {
          capabilityId: 'intel', reads: [], ipcChannels: [], jobIds: [],
          configureRuntime: () => { intelReady = true; configured.push('intel') }
        },
        {
          capabilityId: 'media', reads: [], ipcChannels: [], jobIds: [],
          configureRuntime: (ports: unknown) => {
            const value = ports as { workLog: { list: (input: { limit: number }) => unknown } }
            // 不抛 work-log-store-unavailable 就是通过；返回值也核一次。
            expect(value.workLog.list({ limit: 1 })).toEqual({ items: [] })
            configured.push('media')
          }
        }
      ] as never,
      []
    )
    await assembly.configureCapabilities(['intel', 'media'], ['intel', 'media'], {
      ipc: { register: vi.fn() },
      analysisRepository: createDeferredAnalysisRepository(),
      workLog: createDeferredWorkLog(),
      registerDisposer: () => () => undefined
    } as never)
    expect(configured).toEqual(['intel', 'media'])
    expect(listed).toHaveBeenCalledWith({ limit: 1 })
  })
})
