import { describe, expect, it, vi } from 'vitest'

import type { JobHandler, JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import type { CapabilityJobRegistryEntry } from '../contracts/capabilityJobs'
import {
  capabilityJobDefinitionOf,
  registerDeclaredCapabilityJobs,
  resolveCapabilityJobRegistrations
} from './capabilityJobs'

function runtimeOf() {
  const handlers = new Map<string, JobHandler>()
  const scheduled: ScheduledJobDefinition[] = []
  const removed: string[] = []
  const jobRuntime = {
    registerHandler: (id: string, handler: JobHandler) => { handlers.set(id, handler) },
    setSchedule: (definition: ScheduledJobDefinition) => { scheduled.push(definition) },
    removeSchedule: (id: string) => { removed.push(id) }
  } as unknown as JobRuntime
  return { handlers, scheduled, removed, jobRuntime }
}

const handler: JobHandler = async () => undefined

describe('capability job declarations', () => {
  const entries: readonly CapabilityJobRegistryEntry[] = [
    { id: 'cap.alpha', capabilityId: 'alpha', title: 'Alpha', trigger: { kind: 'interval', intervalMs: 1000, anchor: 'lastStart' }, loadHandler: async () => handler },
    { id: 'cap.beta', capabilityId: 'beta', loadHandler: async () => handler },
    { id: 'cap.alpha.no-handler', capabilityId: 'alpha' }
  ]

  it('builds a scheduled definition with platform defaults from the manifest declaration', () => {
    expect(capabilityJobDefinitionOf(entries[0]!, { productId: 'prod' })).toEqual({
      id: 'cap.alpha', owner: 'product', productId: 'prod', handlerId: 'cap.alpha',
      title: 'Alpha', trigger: { kind: 'interval', intervalMs: 1000, anchor: 'lastStart' },
      payload: {}, audience: 'user'
    })
  })

  it('resolves handlers only for enabled capabilities and reports declarations without handlers', async () => {
    const resolved = await resolveCapabilityJobRegistrations(entries, ['alpha'], { productId: 'prod' })
    expect(resolved.registrations.map((entry) => entry.definition.id)).toEqual(['cap.alpha'])
    expect(resolved.registrations[0]!.handler).toBe(handler)
    expect(resolved.skippedJobIds).toEqual(['cap.alpha.no-handler'])
  })

  it('registers resolved jobs and applies/removes all schedules as one switch', async () => {
    const { handlers, scheduled, removed, jobRuntime } = runtimeOf()
    const result = await registerDeclaredCapabilityJobs(jobRuntime, entries, ['alpha'], { productId: 'prod' })
    expect([...handlers.keys()]).toEqual(['cap.alpha'])
    result.applySchedules(true)
    expect(scheduled.map((definition) => definition.id)).toEqual(['cap.alpha'])
    result.applySchedules(false)
    expect(removed).toEqual(['cap.alpha'])
  })

  it('never invokes a loader for a disabled capability', async () => {
    const loadHandler = vi.fn(async () => handler)
    await resolveCapabilityJobRegistrations([{ id: 'cap.beta', capabilityId: 'beta', loadHandler }], ['alpha'])
    expect(loadHandler).not.toHaveBeenCalled()
  })
})
