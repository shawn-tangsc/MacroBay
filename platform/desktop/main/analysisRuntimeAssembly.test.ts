import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { currentWorkLogActivity } from '@platform/agent-hall/read/workLogActivity'
import { registerAgentHallEventSender } from '@platform/agent-hall/runtime/events'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import type { WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'
import { WORK_LOG_FIXED_ROLE_KEYS } from '@platform/i18n/workLogFixedRoleCopy'

import {
  configurePlatformAnalysisRuntime,
  currentPlatformAnalysisRuntime,
  registerPlatformAnalysisRuntimeFactory,
  resetPlatformAnalysisRuntimeForTests
} from './analysisRuntimeAssembly'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

afterEach(() => {
  registerPlatformAnalysisRuntimeFactory(undefined)
  resetPlatformAnalysisRuntimeForTests()
})

describe('platform analysis runtime assembly', () => {
  it('creates the runtime from a product factory, registers repository and AR IPC, and disposes it', () => {
    const register = vi.fn()
    const registerIpc = vi.fn()
    const dispose = vi.fn()
    const repository = { id: 'repo' }
    registerPlatformAnalysisRuntimeFactory(vi.fn((ports) => ({
      runtime: { ok: true },
      repository,
      registerIpc,
      dispose
    })))
    let disposer: (() => void) | undefined
    configurePlatformAnalysisRuntime({
      ipc: { register },
      registerDisposer: (next: () => void) => { disposer = next; return () => undefined }
    } as never)
    expect(currentPlatformAnalysisRuntime()).toBeDefined()
    expect(registerIpc).toHaveBeenCalledWith(register)
    disposer?.()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(currentPlatformAnalysisRuntime()).toBeUndefined()
  })

  it('does nothing before a product factory registers', () => {
    configurePlatformAnalysisRuntime({ ipc: { register: vi.fn() } } as never)
    expect(currentPlatformAnalysisRuntime()).toBeUndefined()
  })

  it('统一装配后 work log append 触发 appended 事件、活动内存可更新，且只接线一次', () => {
    vi.useFakeTimers()
    const sent: Array<{ event: string; payload: unknown }> = []
    registerAgentHallEventSender((event, payload) => { sent.push({ event, payload }) })
    const database = new DatabaseSync(':memory:')
    try {
      const getRun = vi.fn(() => undefined)
      const factory = vi.fn(() => ({ runtime: { ok: true }, repository: { getRun } }))
      registerPlatformAnalysisRuntimeFactory(factory)
      const ports = { ipc: { register: vi.fn() }, registerDisposer: () => () => undefined }
      configurePlatformAnalysisRuntime(ports as never)
      // 幂等：重复 configure 不重建、不重复接线。
      configurePlatformAnalysisRuntime(ports as never)
      expect(factory).toHaveBeenCalledTimes(1)

      const store = createWorkLogStoreCore(database)
      const entry: WorkLogEntryInput = {
        workKey: 'w:realtime', revision: 1, actorKey: 'chief', eventKind: 'work', status: 'running',
        occurredAt: '2026-12-22T04:24:50.000Z', recordedAt: '2026-12-22T04:24:50.000Z',
        titleKey: WORK_LOG_FIXED_ROLE_KEYS.chiefSelfTest, detailRef: {}, payload: {}
      }
      const appended = store.appendWorkLog(entry)
      expect(sent.filter((item) => item.event === 'appended'))
        .toEqual([{ event: 'appended', payload: { maxSeq: appended.seq } }])

      const activity = currentWorkLogActivity()
      expect(activity).toBeDefined()
      activity!.enter({ actorKey: 'chief', workKey: 'run:r1', step: 'analyzing', at: '2026-12-22T04:24:50.000Z' })
      expect(activity!.snapshot().items.map((item) => item.workKey)).toEqual(['run:r1'])
      expect(getRun).toHaveBeenCalledWith('r1')
      vi.advanceTimersByTime(300)
      expect(sent.filter((item) => item.event === 'activity')).toHaveLength(1)
    } finally {
      database.close()
      registerAgentHallEventSender(undefined)
      vi.useRealTimers()
    }
  })
})
