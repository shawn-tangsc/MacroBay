import type { AgentCapabilityId } from './capabilities'
import { currentAgentFrameworkProvider } from './providerSelection'

/**
 * 能力不被当前提供方支持时的具名错误（方案 §3.3 / §7）。
 *
 * 不许返回空数组 / 空对象冒充「这次没有」，也不许由适配层用别的办法模拟；
 * 产品侧拿到它后自己决定降级文案。
 */
export class AgentCapabilityUnsupportedError extends Error {
  readonly code = 'agent-capability-unsupported' as const
  readonly capability: AgentCapabilityId
  readonly providerId: string
  readonly reason: 'not-in-framework' | 'not-implemented' | 'partial'
  readonly missing?: readonly string[]

  constructor(input: Readonly<{
    capability: AgentCapabilityId
    providerId: string
    reason: 'not-in-framework' | 'not-implemented' | 'partial'
    missing?: readonly string[]
  }>) {
    super(
      `agent capability unsupported: ${input.capability} (provider: ${input.providerId}, reason: ${input.reason}` +
      `${input.missing !== undefined && input.missing.length > 0 ? `, missing: ${input.missing.join(', ')}` : ''})`
    )
    this.name = 'AgentCapabilityUnsupportedError'
    this.capability = input.capability
    this.providerId = input.providerId
    this.reason = input.reason
    if (input.missing !== undefined) this.missing = input.missing
  }
}

/** 调用任何能力入口之前的统一检查：当前提供方声明不支持就抛具名错误，不静默降级。 */
export function requireAgentCapability(capability: AgentCapabilityId): void {
  const provider = currentAgentFrameworkProvider()
  const support = provider.capabilities[capability]
  if (support.state === 'supported') return
  if (support.state === 'unsupported') {
    throw new AgentCapabilityUnsupportedError({
      capability,
      providerId: provider.id,
      reason: support.reason
    })
  }
  throw new AgentCapabilityUnsupportedError({
    capability,
    providerId: provider.id,
    reason: 'partial',
    missing: support.missing
  })
}
