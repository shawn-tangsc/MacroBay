import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'
import { guardedIntelligenceTool } from './intelligenceToolGuard'
import type {
  CapabilityDomain,
  IntelligenceAgentCapability
} from '@platform/ai/product-tools/capabilityTypes'
import {
  describeCapabilitiesInputSchema,
  describeCapabilitiesOutputSchema
} from '@platform/ai/product-tools/readCapabilitySchemas'

/**
 * `describe_intelligence_capabilities`：能力清单（按域分组，含 id、类型、标题、说明与必填字段名）。
 *
 * 从产品 `agent-capabilities/readHandlers.ts` 归位（§4.1.20.4）。能力目录、域顺序与语言解析由
 * 装配经 `setIntelligenceCapabilitiesCatalogPort` 注入；未接线时抛具名错误，不返回空清单冒充「没有能力」。
 */
export const describeCapabilitiesTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '列出本产品当前提供给 Agent 的能力（按域分组，含 id、类型、标题、说明与必填字段名），用于在调用前确认某个域有哪些工具可用。限制：只列出已注册的能力，不返回实现细节、handlerId 或任何凭据；可按 domain 过滤，未知域等同于空分组。',
  title: { 'zh-CN': '能力清单', 'en-US': 'Capability discovery' },
  inputSchema: describeCapabilitiesInputSchema,
  outputSchema: describeCapabilitiesOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'describe-intelligence-capabilities',
  discoveryDomain: 'operations'
})

export type IntelligenceCapabilitiesCatalogPort = Readonly<{
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
  domainOrder: readonly CapabilityDomain[]
  capabilities: () => readonly IntelligenceAgentCapability[]
}>

let boundPort: IntelligenceCapabilitiesCatalogPort | undefined

/** 产品装配在启动时接上能力目录读口；传 `undefined` 只供用例清理。 */
export function setIntelligenceCapabilitiesCatalogPort(
  port: IntelligenceCapabilitiesCatalogPort | undefined
): void {
  boundPort = port
}

function requiredFields(schema: Record<string, unknown>): string[] {
  const required = schema.required
  return Array.isArray(required)
    ? required.filter((field): field is string => typeof field === 'string')
    : []
}

export async function handleDescribeIntelligenceCapabilitiesTool(input: unknown): Promise<unknown> {
  if (boundPort === undefined) throw new ProductToolGuardError('handler-error', 'intelligence-capabilities-catalog-not-wired')
  const port = boundPort
  return guardedIntelligenceTool(input, describeCapabilitiesTool.inputSchema, undefined, async () => {
    const { domain = 'all' } = (input ?? {}) as { domain?: 'all' | CapabilityDomain }
    const language = await port.getAppLanguage()
    const capabilities = port.capabilities()
    const domains = port.domainOrder
      .filter((candidate) => domain === 'all' || domain === candidate)
      .map((candidate) => ({
        domain: candidate,
        capabilities: capabilities
          .filter((capability) => capability.domain === candidate)
          .map((capability) => ({
            id: capability.id,
            kind: capability.kind,
            title: capability.title[language],
            description: capability.description,
            requiredFields: requiredFields(capability.inputSchema)
          }))
      }))
      .filter((group) => group.capabilities.length > 0)

    return { state: 'available', domains }
  })
}
