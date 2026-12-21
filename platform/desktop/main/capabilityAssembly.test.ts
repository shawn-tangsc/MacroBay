import { describe, expect, it, vi } from 'vitest'

import { createCapabilityAssembly, runCapabilityAssembly, type CapabilityRuntimePorts } from './capabilityAssembly'
import {
  currentCapabilityQueryDispatch,
  resetCapabilityQuerySignalProducersForTests
} from '@platform/ai/analysis-run/query/capabilityQueryDispatch'

const basePorts = {
  productId: 'demo',
  dataDir: '/tmp/demo',
  now: () => '2026-01-01T00:00:00.000Z',
  jobRuntime: {},
  workerRuntime: {},
  eventBusRuntime: {},
  ipc: { register: () => undefined, emit: () => undefined },
  notifications: {},
  platformFetch: (async () => new Response()) as typeof fetch,
  getNetworkSettings: async () => ({}),
  createPlatformWebSocket: () => class {},
  getAppLanguage: async () => 'zh-CN' as const,
  getTimeZone: () => 'UTC',
  getProviderState: async () => ({}),
  structuredModelInvocation: {},
  analysisRepository: {}
} as unknown as Omit<CapabilityRuntimePorts, 'readPorts'>

describe('capability assembly runtime', () => {
  it('runs common first, then configured capabilities in order, starts in order and disposes in reverse', async () => {
    const calls: string[] = []
    const seenReadPorts: unknown[] = []
    const assembly = createCapabilityAssembly(
      [
        {
          capabilityId: 'common',
          kind: 'common',
          configureRuntime: (ports) => {
            seenReadPorts.push(ports.readPorts.get('common'))
            calls.push('configure:common')
            return {
              start: () => { calls.push('start:common') },
              dispose: () => { calls.push('dispose:common') }
            }
          }
        },
        {
          capabilityId: 'alpha',
          reads: ['common'],
          configureRuntime: () => {
            calls.push('configure:alpha')
            return { start: () => { calls.push('start:alpha') }, dispose: () => { calls.push('dispose:alpha') } }
          }
        },
        { capabilityId: 'beta' }
      ],
      [
        { capabilityId: 'common', readPorts: { value: 1 } },
        { capabilityId: 'unused', readPorts: { value: 2 } }
      ]
    )
    const instance = await assembly.configure(['beta', 'alpha'], basePorts)
    expect(calls).toEqual(['configure:common', 'configure:alpha', 'start:common', 'start:alpha'])
    expect(seenReadPorts).toEqual([{ value: 1 }])
    instance.dispose?.()
    expect(calls).toEqual([
      'configure:common', 'configure:alpha', 'start:common', 'start:alpha',
      'dispose:alpha', 'dispose:common'
    ])
  })

  it('fails closed when an enabled capability is unknown', async () => {
    const assembly = createCapabilityAssembly([], [])
    expect(assembly.validate(['missing'])).toEqual([{ code: 'unknown-capability', capabilityId: 'missing' }])
    await expect(assembly.configure(['missing'], basePorts)).rejects.toThrow('capability-assembly-invalid')
  })

  it('fails closed when a required read port is missing or its capability is disabled', async () => {
    const assembly = createCapabilityAssembly([
      { capabilityId: 'alpha', reads: ['target'] }
    ], [])
    expect(assembly.validate(['alpha'])).toEqual([
      { code: 'read-capability-disabled', capabilityId: 'alpha', target: 'target' },
      { code: 'read-port-missing', capabilityId: 'alpha', target: 'target' }
    ])
  })

  it('fails closed when an ipc channel is outside product.serviceRoutes or duplicated', () => {
    const assembly = createCapabilityAssembly([
      { capabilityId: 'alpha', ipcChannels: ['demo.read', 'demo.missing'], jobIds: ['demo.job'] },
      { capabilityId: 'beta', ipcChannels: ['demo.read'], jobIds: ['demo.job'] }
    ], [])
    expect(assembly.validate(['alpha', 'beta'], ['demo.read'])).toEqual([
      { code: 'ipc-channel-outside-routes', capabilityId: 'alpha', channel: 'demo.missing' },
      { code: 'duplicate-ipc-channel', capabilityId: 'beta', channel: 'demo.read' },
      { code: 'duplicate-job-id', capabilityId: 'beta', jobId: 'demo.job' }
    ])
  })

  it('registers all generated read ports into the registry', async () => {
    const seen = vi.fn()
    const assembly = createCapabilityAssembly([
      { capabilityId: 'reader', configureRuntime: (ports) => { seen(ports.readPorts.get('data')); } }
    ], [{ capabilityId: 'data', readPorts: { ok: true } }])
    await assembly.configure(['reader'], basePorts)
    expect(seen).toHaveBeenCalledWith({ ok: true })
  })

  it('configures only the selected capabilities while keeping assembly order', async () => {
    const calls: string[] = []
    const assembly = createCapabilityAssembly([
      { capabilityId: 'common', kind: 'common', configureRuntime: () => { calls.push('common') } },
      { capabilityId: 'alpha', configureRuntime: () => { calls.push('alpha') } },
      { capabilityId: 'beta', configureRuntime: () => { calls.push('beta') } }
    ], [])
    await assembly.configureCapabilities(['beta', 'alpha'], ['alpha'], basePorts)
    expect(calls).toEqual(['alpha'])
  })
})

describe('runCapabilityAssembly transitional entry', () => {
  it('validates enabled capabilities and delegates to the legacy port builder when provided', async () => {
    const legacy = vi.fn()
    await runCapabilityAssembly({
      enabledCapabilities: ['briefing', 'intelligence'],
      legacyConfigureRuntime: legacy
    })
    expect(legacy).toHaveBeenCalledTimes(1)
  })

  it('fails closed before the legacy builder for an unknown capability', async () => {
    const legacy = vi.fn()
    await expect(runCapabilityAssembly({
      enabledCapabilities: ['missing'],
      legacyConfigureRuntime: legacy
    })).rejects.toThrow('capability-assembly-invalid')
    expect(legacy).not.toHaveBeenCalled()
  })

  it('registers the capability query dispatch on configure and clears it on dispose', async () => {
    resetCapabilityQuerySignalProducersForTests()
    const assembly = createCapabilityAssembly([{ capabilityId: 'alpha' }], [])
    const instance = await assembly.configure(['alpha'], basePorts)
    expect(currentCapabilityQueryDispatch()).toBeDefined()
    instance.dispose?.()
    expect(currentCapabilityQueryDispatch()).toBeUndefined()
  })
})
