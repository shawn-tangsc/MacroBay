import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  configurePlatformAnalysisRuntime,
  currentPlatformAnalysisRuntime,
  registerPlatformAnalysisRuntimeFactory,
  resetPlatformAnalysisRuntimeForTests
} from './analysisRuntimeAssembly'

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
})
