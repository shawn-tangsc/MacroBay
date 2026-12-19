import { agentRoles } from './agentRoleCatalog'

/**
 * 推送该署谁的名字（2026-12-10）。
 *
 * 背景：`daily-brief-editor` / `news-sentiment-analyst` / `macro-event-analyst` 三个旧智能体已按用户
 * 要求退役、不再注册，登记清单里它们却还被三条推送的 `sourceAgentId` 指着——手机回复时会被交给一个
 * 不存在的角色。这里改成**按生肖角色取 agentId**（`agentRoles` 是那份唯一的角色表），不另写一份
 * 名字清单；哪天角色改名，这里跟着变。
 *
 * 找不到就返回 `undefined`（平台对 `sourceAgentId` 可缺省，不传就不记、也不报错），
 * **不许硬映射**到一个看起来像的角色。
 */
export function notificationAuthorOf(zodiacKey: string): string | undefined {
  return agentRoles.find(role => role.zodiacKey === zodiacKey)?.agentId
}
