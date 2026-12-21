import { describe, expect, it } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import type { ProductAgentToolHandlerRegistration } from '@platform/ai/product-tools/productAgentToolBootstrapContracts'

import { intelligenceAgentCapabilities } from './capabilityCatalog'
import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { assertCapabilityRegistration, registerIntelligenceAgentToolHandlers } from './handlerRegistry'

const jobRuntime = {} as JobRuntime
// Registration reads no module or facade state; the handlers that do are invoked one at a time in
// their own suites, so these seams only have to exist.
const operationFacades = { macroCalendarOps: {} as never, crossAssetOps: {} as never, intelligenceModule: {} as never }

const context = {
  toolCallId: 'tool-call-1',
  productId: 'market-intelligence',
  toolName: 'test',
  schemaVersion: 1,
  agentId: 'crypto-market-analyst',
  agentSessionId: 'session-1',
  signal: new AbortController().signal,
  log: async () => undefined
} satisfies ToolCallContext

function registerAll(getAppLanguage?: () => Promise<'zh-CN' | 'en-US'>) {
  const registrations = new Map<string, ProductAgentToolHandlerRegistration>()
  registerIntelligenceAgentToolHandlers(
    (registration) => registrations.set(registration.handlerId, registration),
    { jobRuntime, ...operationFacades, ...(getAppLanguage ? { getAppLanguage } : {}) }
  )
  return registrations
}

describe('intelligence agent handler registry', () => {
  it('registers one handler per catalog entry, with the catalog handler ids', () => {
    const registrations = registerAll()
    expect(registrations.size).toBe(intelligenceAgentCapabilities.length)
    for (const capability of intelligenceAgentCapabilities) {
      const registration = registrations.get(capability.handlerId)
      expect(registration).toBeDefined()
      expect(registration?.productId).toBe('market-intelligence')
      expect(typeof registration?.handle).toBe('function')
    }
  })

  it('refuses a capability that does not declare a handlerId', () => {
    expect(() => assertCapabilityRegistration({ id: 'unbound', handlerId: '' })).toThrow(
      /no handlerId/
    )
  })
})
