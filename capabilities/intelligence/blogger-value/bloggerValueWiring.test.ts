import { describe, expect, it, vi } from 'vitest'

import { INTELLIGENCE_BLOGGER_VALUE_JOB } from '../jobs/jobIds'
import { registerBloggerValueRuntime } from './bloggerValueWiring'

describe('registerBloggerValueRuntime 装配守卫', () => {
  it('registers the value handler and 30-minute interval schedule; dispose removes the schedule', () => {
    const handlers = new Map<string, unknown>()
    const schedules = new Map<string, unknown>()
    const jobRuntime = {
      registerHandler: (id: string, handler: unknown) => { handlers.set(id, handler) },
      setSchedule: (definition: { id: string }) => { schedules.set(definition.id, definition) },
      removeSchedule: (id: string) => { schedules.delete(id) }
    }
    const handle = registerBloggerValueRuntime({
      jobRuntime: jobRuntime as never,
      dataDir: '/tmp/blogger-value-wiring-test',
      now: () => '2026-12-25T06:30:00.000Z',
      log: vi.fn(),
      self: () => undefined
    })
    expect(handlers.has(INTELLIGENCE_BLOGGER_VALUE_JOB)).toBe(true)
    expect(schedules.get(INTELLIGENCE_BLOGGER_VALUE_JOB)).toMatchObject({
      id: INTELLIGENCE_BLOGGER_VALUE_JOB,
      owner: 'capability',
      capabilityId: 'intelligence',
      handlerId: INTELLIGENCE_BLOGGER_VALUE_JOB,
      audience: 'internal',
      trigger: { kind: 'interval', intervalMs: 30 * 60 * 1000, anchor: 'lastComplete' },
      payload: {}
    })
    handle.dispose()
    expect(schedules.has(INTELLIGENCE_BLOGGER_VALUE_JOB)).toBe(false)
  })
})
