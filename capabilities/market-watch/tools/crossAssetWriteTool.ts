import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import type { CapabilityActionRules } from '@platform/ai/product-tools/strictInputGuard'

/**
 * 跨资产接口写工具（`configure_cross_asset_interface`）的入参/产出声明与动作字段规则。
 *
 * 从产品 `agent-capabilities/writeCapabilitySchemas.ts` 与 `capabilityCatalog.ts` 归位到本能力；
 * 工具元数据、动作规则与 handler 同住一个包，产品只保留薄装配。
 */
const actionSchema = (values: readonly string[]) => ({ type: 'string', enum: values }) as const

const auditProperties = {
  revisionBefore: { type: 'string' },
  revisionAfter: { type: 'string' },
  changed: { type: 'object' },
  auditFailed: { type: 'boolean' }
} as const

const auditRequired = ['revisionBefore', 'revisionAfter', 'changed'] as const

export const configureCrossAssetInterfaceInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: actionSchema(['acquire', 'renew', 'release', 'refresh', 'test-interface', 'cancel-test']),
    leaseId: { type: 'string', 'x-maxStringLength': 128 }
  }
} as const

export const configureCrossAssetInterfaceOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...auditRequired],
  properties: {
    state: { type: 'string' },
    leaseId: { type: 'string' },
    expiresAt: { type: 'number' },
    assets: { type: 'object' },
    testedAt: { type: 'number' },
    ...auditProperties
  }
} as const

/** 每个动作允许/必填的字段；与旧目录 `intelligenceWriteActionRules` 的同项一字不差。 */
export const configureCrossAssetInterfaceActionRules: Readonly<Record<string, CapabilityActionRules>> = Object.freeze({
  configure_cross_asset_interface: {
    acquire: [],
    renew: { fields: ['leaseId'], required: ['leaseId'] },
    release: { fields: ['leaseId'], required: ['leaseId'] },
    refresh: { fields: ['leaseId'], required: ['leaseId'] },
    'test-interface': [],
    'cancel-test': []
  }
})

export const configureCrossAssetInterfaceTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '维护跨资产观察接口的租约与连通性，每次调用都会先请用户确认。动作：acquire 获取租约；renew、release、refresh 对一个 leaseId 续租、释放或刷新；test-interface 触发一次接口测试；cancel-test 取消正在运行的测试。限制：只返回状态枚举、leaseId、到期时间与逐资产 rest/ws 布尔值，不返回端点、URL、请求头或任何凭据；接口未启用或运行时不可用时返回 unavailable，不伪造成功。',
  title: { 'zh-CN': '维护跨资产接口', 'en-US': 'Configure cross-asset interface' },
  inputSchema: configureCrossAssetInterfaceInputSchema,
  outputSchema: configureCrossAssetInterfaceOutputSchema,
  schemaVersion: 1,
  readOnly: false,
  requiresTemporalBoundary: false,
  requiresApproval: 'always',
  timeoutMs: 15_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'configure-cross-asset-interface'
})
