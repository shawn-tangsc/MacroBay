import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { POLICY_PATH_IPC_METHODS } from '@capabilities/macro-research/browser'
import type { PolicyPathQueryService } from '@capabilities/macro-research'

const productId = 'market-intelligence'

export { POLICY_PATH_IPC_METHODS }

export const policyPathIpcPolicy = {
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
} as const

export function registerPolicyPathIpc(
  register: ProductIpcRegistrar,
  service: Pick<PolicyPathQueryService, 'read'>,
  now: () => string = () => new Date().toISOString()
): void {
  register(productId, POLICY_PATH_IPC_METHODS.read, async (payload) => {
    const asOf = canonicalAsOf(payload) ?? now()
    const reading = service.read({ asOf })
    return reading ? { state: 'available' as const, asOf, reading } : { state: 'unavailable' as const, failureCode: 'no-meeting' as const }
  })
}

function canonicalAsOf(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const value = (payload as { asOf?: unknown }).asOf
  return typeof value === 'string' && policyPathIpcPolicy.canonicalUtcMillisPattern.test(value) ? value : undefined
}
