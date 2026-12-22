import { describe, expect, it, vi } from 'vitest'

import { configureCapabilityRuntimes, enabledCapabilityEntries, type CapabilityAssemblyEntry } from './assembly'

describe('capability assembly', () => {
  const calls: string[] = []
  const entries: readonly CapabilityAssemblyEntry[] = [
    { capabilityId: 'alpha', configureRuntime: () => { calls.push('alpha') } },
    { capabilityId: 'beta' },
    { capabilityId: 'gamma', configureRuntime: () => { calls.push('gamma') } }
  ]

  it('filters entries by enabled product capabilities', () => {
    expect(enabledCapabilityEntries(entries, ['alpha', 'missing']).map((entry) => entry.capabilityId)).toEqual(['alpha'])
  })

  it('configures only enabled capabilities that declare a runtime', () => {
    calls.length = 0
    const configured = configureCapabilityRuntimes(entries, ['alpha', 'beta', 'gamma'], { now: 'x' })
    expect(configured).toEqual(['alpha', 'gamma'])
    expect(calls).toEqual(['alpha', 'gamma'])
  })

  it('skips entries whose capability is disabled', () => {
    const run = vi.fn()
    configureCapabilityRuntimes([{ capabilityId: 'alpha', configureRuntime: run }], [], {})
    expect(run).not.toHaveBeenCalled()
  })
})
