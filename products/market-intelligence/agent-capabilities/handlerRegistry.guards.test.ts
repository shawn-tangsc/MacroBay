import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import type { ProductAgentToolHandlerRegistration } from '@platform/ai/product-tools/productAgentToolBootstrapContracts'

const fixture = vi.hoisted(() => ({ forceUnguarded: false }))

vi.mock('@platform/ai/product-tools/wrapProductToolHandler', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@platform/ai/product-tools/wrapProductToolHandler')>()
  return {
    ...actual,
    wrapProductToolHandler: (
      options: Parameters<typeof actual.wrapProductToolHandler>[0]
    ): ReturnType<typeof actual.wrapProductToolHandler> =>
      fixture.forceUnguarded
        ? ({
            capabilityId: options.capability.id,
            handle: async () => ({ ok: true })
          } as unknown as ReturnType<typeof actual.wrapProductToolHandler>)
        : actual.wrapProductToolHandler(options)
  }
})

const { registerIntelligenceAgentToolHandlers } = await import('./handlerRegistry')

const jobRuntime = {} as JobRuntime

function attemptRegistration(): {
  registrations: Map<string, ProductAgentToolHandlerRegistration>
  error: unknown
} {
  const registrations = new Map<string, ProductAgentToolHandlerRegistration>()
  try {
    registerIntelligenceAgentToolHandlers(
      (registration) => registrations.set(registration.handlerId, registration),
      { jobRuntime, intelligenceModule: {} as never, macroCalendarOps: {} as never, crossAssetOps: {} as never }
    )
    return { registrations, error: undefined }
  } catch (error) {
    return { registrations, error }
  }
}

describe('intelligence handler registry guards', () => {
  beforeEach(() => {
    fixture.forceUnguarded = false
  })

  it('refuses a non-guarded handler and lets nothing into the registry', () => {
    fixture.forceUnguarded = true

    const { registrations, error } = attemptRegistration()

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/unguarded handler/)
    expect(registrations.size).toBe(0)
  })
})
