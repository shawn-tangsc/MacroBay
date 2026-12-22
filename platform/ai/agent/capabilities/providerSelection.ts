/**
 * 当前生效的 agent 框架提供方选择。
 *
 * 装配点从设置读入 configured id（还没接设置之前缺省 dsh）；测试可以注入
 * 额外的提供方清单（例如 stub）来验证可切换性。切换保存项在设置里，不改产品与通用角色。
 */
import {
  AGENT_FRAMEWORK_PROVIDERS,
  resolveAgentFrameworkProvider,
  type AgentFrameworkProvider
} from '../frameworks'

let configuredProviderId: string | undefined
let configuredProviders: readonly AgentFrameworkProvider[] = AGENT_FRAMEWORK_PROVIDERS

export function configureAgentFrameworkProvider(input: Readonly<{
  id?: string
  providers?: readonly AgentFrameworkProvider[]
}>): void {
  configuredProviderId = input.id
  configuredProviders = input.providers ?? AGENT_FRAMEWORK_PROVIDERS
}

export function resetAgentFrameworkProviderSelection(): void {
  configureAgentFrameworkProvider({})
}

export function currentAgentFrameworkProvider(): AgentFrameworkProvider {
  return resolveAgentFrameworkProvider(configuredProviderId, configuredProviders)
}
