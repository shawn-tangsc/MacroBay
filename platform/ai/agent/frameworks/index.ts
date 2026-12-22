/**
 * agent 框架提供方注册表与**唯一选帧点**（方案 §4）。
 *
 * 选择在设置里（用户 2026-12-15：换框架＝换提供方，不改产品与通用角色）。
 * 找不到选中的 id 就抛具名错误并列出可用项，**不许回落 dsh**——回落会让
 * 「选了 A 实际跑 B」永远查不出来。默认值只在用户还没选过时生效。
 *
 * 本批是 data-only：只有 id / label / 能力声明，提供方进程的 `create(deps)` 等
 * 能力门面接上真实提供方时再加，不预造空壳。
 */
import { AGENT_CAPABILITY_IDS, type AgentCapabilityId, type FrameworkCapabilities } from '../capabilities/capabilities'
import { DSH_CAPABILITIES } from './dsh/dshCapabilities'

export type AgentFrameworkProviderId = string

export type AgentFrameworkProvider = Readonly<{
  id: AgentFrameworkProviderId
  label: string
  capabilities: FrameworkCapabilities
}>

export const AGENT_FRAMEWORK_PROVIDERS: readonly AgentFrameworkProvider[] = Object.freeze([
  Object.freeze({
    id: 'dsh' as const,
    label: 'DSH',
    capabilities: DSH_CAPABILITIES
  })
])

export const DEFAULT_AGENT_FRAMEWORK_PROVIDER_ID: AgentFrameworkProviderId = 'dsh'

export class AgentFrameworkProviderNotFoundError extends Error {
  readonly code = 'agent-framework-provider-not-found' as const
  readonly requestedId: string
  readonly availableIds: readonly AgentFrameworkProviderId[]

  constructor(requestedId: string, availableIds: readonly AgentFrameworkProviderId[]) {
    super(`agent framework provider not found: ${requestedId} (available: ${availableIds.join(', ')})`)
    this.name = 'AgentFrameworkProviderNotFoundError'
    this.requestedId = requestedId
    this.availableIds = availableIds
  }
}

/**
 * 按设置里选中的 id 找提供方；没选过（undefined/空白）用默认 dsh。
 * 显式传了不存在的 id → 具名错误，不静默换一家。
 */
export function resolveAgentFrameworkProvider(
  configuredId?: string,
  providers: readonly AgentFrameworkProvider[] = AGENT_FRAMEWORK_PROVIDERS
): AgentFrameworkProvider {
  const requested = configuredId === undefined ? '' : configuredId.trim()
  const wanted = requested === '' ? DEFAULT_AGENT_FRAMEWORK_PROVIDER_ID : requested
  const found = providers.find((provider) => provider.id === wanted)
  if (found === undefined) {
    throw new AgentFrameworkProviderNotFoundError(wanted, providers.map((provider) => provider.id))
  }
  return found
}

/** 能力声明里「这个能力现在能不能用」的查询；未知能力名直接类型挡死。 */
export function capabilitySupportOf(
  provider: AgentFrameworkProvider,
  capability: AgentCapabilityId
): FrameworkCapabilities[AgentCapabilityId] {
  return provider.capabilities[capability]
}

/** 编译期确认声明表覆盖全部能力 id；导出给测试引用，避免第二份清单。 */
export const AGENT_CAPABILITY_IDS_FOR_TEST: readonly AgentCapabilityId[] = AGENT_CAPABILITY_IDS
