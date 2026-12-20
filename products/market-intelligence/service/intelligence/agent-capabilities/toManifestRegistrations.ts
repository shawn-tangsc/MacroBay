import type { ProductAgentToolRegistration } from '@platform/product-manifest'

import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'

const PRODUCT_ID = 'market-intelligence'

/**
 * Catalog → manifest (design 152 §2). The catalog is the only hand-written list: read tools run
 * without approval, writes always ask. `requiresTemporalBoundary` is derived from the declared input
 * rather than copied, so a new time-bounded read cannot claim to be a "now" snapshot by omission.
 */
export function toManifestRegistrations(
  capabilities: readonly IntelligenceAgentCapability[]
): ProductAgentToolRegistration[] {
  return capabilities.map((capability) => {
    // `readOnly` 说的是「有没有副作用」，不是「是不是 write」：
    // discovery（列能力）确实只读；**handoff 不是**——它请读者去设置里填凭据，是一次动作邀请。
    // 把它标成只读，暴露层（MCP）就会当成普通只读工具给外部 agent（2026-12-04 实测暴露出了
    // request_source_credential）。所以 handoff 按非只读处理，因此也要走审批。
    const readOnly = capability.kind === 'read' || capability.kind === 'discovery'
    return {
      toolName: capability.id,
      productId: PRODUCT_ID,
      handlerId: capability.handlerId,
      inputSchema: capability.inputSchema,
      outputSchema: capability.outputSchema,
      schemaVersion: 1,
      description: capability.description,
      title: capability.title,
      readOnly,
      requiresTemporalBoundary: declaresTemporalBoundary(capability.inputSchema),
      requiresApproval: readOnly ? 'never' : 'always',
      timeoutMs: capability.timeoutMs,
      maxOutputBytes: capability.maxOutputBytes
    }
  })
}

function declaresTemporalBoundary(inputSchema: Record<string, unknown>): boolean {
  const required = inputSchema.required
  return Array.isArray(required) && required.includes('asOf')
}
