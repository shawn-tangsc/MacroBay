/**
 * 名册注册（B1）：名册只存在产品/能力那一侧，平台**一次注册**后由同一份名册派生：
 *
 *  - `agentHallActorPolicy()`：写权限（名册全体 + 固定角色）、lead 清单、小弟→所属 lead；
 *  - `agentHallProjection()` 里的 `roster`：显示名单（**不放头像 URL**，头像走渲染层 URL 表）。
 *
 * 两处注册（写权限一份、显示名单一份）会让「谁能写」和「殿上画谁」漂开，所以这里只留一个口；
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
