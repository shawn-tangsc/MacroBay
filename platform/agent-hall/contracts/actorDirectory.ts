import type { LocalizedText } from '../../product-manifest'

/**
 * 工作记录里的**执行者名字表**（C3 显示侧）：只给行内/活动条/详情取名与取色，不占殿的岗位格。
 *
 * 岗位格只来自能力注册表的 lead（`AgentRosterPort`）；其余仍在产品旧表里的角色（当前 10 只）
 * 写下的记录仍要在首页任务列表、殿活动条与详情里显示正确的角色名。所以单独注册这份名字表：
 * 覆盖「能力注册表里的 lead/deputy + 产品旧表其余角色」，由产品装配期提供。
 */
export type AgentDirectoryEntry = Readonly<{
  agentId: string
  title: LocalizedText
  roleTitle?: LocalizedText
  color?: string
  ownerAgentId?: string
  order?: number
}>

export type AgentDirectoryPort = Readonly<{ list: () => readonly AgentDirectoryEntry[] }>

let registered: AgentDirectoryPort | undefined

export function registerAgentDirectory(port: AgentDirectoryPort): void {
  if (registered !== undefined) throw new Error('agent-hall: actor directory already registered')
  registered = port
}

export function currentAgentDirectory(): AgentDirectoryPort | undefined {
  return registered
}

export function resetAgentDirectoryForTests(): void {
  registered = undefined
}
