import { describe, expect, it, vi } from 'vitest'

import { ROOSTER_ANALYSIS_IPC_METHODS } from '../shared/rooster/roosterAnalysis'
import { registerRoosterAnalysisIpc } from './roosterIpc'
import type { RoosterReadDeps } from './roosterReadModel'

function deps(): RoosterReadDeps {
  return {
    readPorts: { get: () => undefined },
    timeZone: 'Asia/Shanghai',
    getLanguage: async () => 'zh-CN',
    now: () => '2026-12-26T01:00:00.000Z'
  }
}

function collect(): { handlers: Map<string, (payload?: unknown) => Promise<unknown>>; register: (productId: string, method: string, handler: (payload?: unknown) => Promise<unknown>) => void } {
  const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
  return { handlers, register: (_productId, method, handler) => { handlers.set(method, handler) } }
}

describe('酉鸡 IPC 注册', () => {
  it('四条方法都注册；refresh 交给注入的触发缝，返回排队', async () => {
    const { handlers, register } = collect()
    const requestRefresh = vi.fn(async () => ({ state: 'queued' as const }))
    registerRoosterAnalysisIpc(register as never, deps(), requestRefresh)
    expect([...handlers.keys()].sort()).toEqual(Object.values(ROOSTER_ANALYSIS_IPC_METHODS).sort())
    const handler = handlers.get(ROOSTER_ANALYSIS_IPC_METHODS.refresh)
    await expect(handler?.()).resolves.toEqual({ state: 'queued' })
    expect(requestRefresh).toHaveBeenCalledTimes(1)
  })

  it('没有触发缝时 refresh 明确回 unavailable，不假装排队', async () => {
    const { handlers, register } = collect()
    registerRoosterAnalysisIpc(register as never, deps())
    await expect(handlers.get(ROOSTER_ANALYSIS_IPC_METHODS.refresh)?.()).resolves.toEqual({ state: 'unavailable', reasonCode: 'refresh-not-wired' })
  })

  it('没有读口时 today 回 unavailable', async () => {
    const { handlers, register } = collect()
    registerRoosterAnalysisIpc(register as never, deps())
    await expect(handlers.get(ROOSTER_ANALYSIS_IPC_METHODS.today)?.()).resolves.toEqual({ state: 'unavailable', reasonCode: 'read-port-missing' })
  })
})
