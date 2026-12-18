/**
 * 名册注册（B1）：名册只存在产品/能力那一侧，平台**一次注册**后由同一份名册派生：
 *
 *  - `agentHallActorPolicy()`：写权限（名册全体 + 固定角色）、lead 清单、小弟→所属 lead；
 *  - `agentHallProjection()` 里的 `roster`：显示名单（**不放头像 URL**，头像走渲染层 URL 表）。
 *
 * 2026-12-18 C3 显示侧提前：注册进来的是由 `capabilities/generated/capabilityRegistry.ts`
 * 构建的**显示名册**（当前只有 event-watch / we-media 两包）；`recordWork` 的写入校验
 * 暂仍由产品旧表 `createWorkLogActorPolicy` 负责（其余 10 只不回归），等它们迁完再统一收口。
 *
 * 当前这里只注册显示名单一份；写校验仍走产品旧表。等 C3/C6 收口后，同一份注册回写权限。
 * 重复注册直接抛——装配期第二次注册就是接错线。
 */
import {
  AGENT_HALL_DIAGNOSTICS,
  createWorkLogActorPolicy,
  type AgentRosterPort,
  type WorkLogActorPolicy
} from './actorRoster'

let registered: AgentRosterPort | undefined

export function registerAgentRoster(port: AgentRosterPort): void {
  if (registered !== undefined) throw new Error('agent-hall: roster already registered')
  registered = port
}

export function currentAgentRoster(): AgentRosterPort | undefined {
  return registered
}

/** 写权限 / lead 口径的唯一策略：未注入名册时只认固定角色、lead 为空、记 roster-missing。 */
export function agentHallActorPolicy(): WorkLogActorPolicy {
  if (registered === undefined) {
    console.warn(AGENT_HALL_DIAGNOSTICS.rosterMissing)
  }
  return createWorkLogActorPolicy(registered)
}

export function resetAgentRosterForTests(): void {
  registered = undefined
}
