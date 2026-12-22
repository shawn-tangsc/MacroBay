/**
 * 群成员名单：平台不 import 任何产品角色表，角色列表与默认成员角色全部由调用方传入。
 *
 * 宿主固定加在第一格；给了主人（zodiacKey 或 agentId）就加主人与指定帮忙者，
 * 缺谁只记进 missing、照常建群（一个名字解析不出不该拖垮这一单）。
 */
import { GROUP_HOST_BOT } from './groupProtocol'

export type GroupMemberRole = Readonly<{
  agentId: string
  zodiacKey?: string
  title: string
}>

export function groupMemberNames(input: Readonly<{
  /** 调用方给的角色表（生产传产品角色表；用例可注入缺角色的表）。 */
  roles: readonly GroupMemberRole[]
  hostName?: string
  ownerZodiacKey?: string
  ownerAgentId?: string
  helperAgentIds?: readonly string[]
}>): Readonly<{ names: readonly string[]; missing: readonly string[] }> {
  const names: string[] = [input.hostName ?? GROUP_HOST_BOT]
  const missing: string[] = []
  const roles = input.roles
  if (input.ownerZodiacKey !== undefined || input.ownerAgentId !== undefined) {
    const owner = input.ownerAgentId === undefined
      ? roles.find((entry) => entry.zodiacKey === input.ownerZodiacKey)
      : roles.find((entry) => entry.agentId === input.ownerAgentId)
    if (owner === undefined) missing.push(input.ownerAgentId ?? input.ownerZodiacKey ?? '')
    else names.push(owner.title)
    for (const helperId of input.helperAgentIds ?? []) {
      const helper = roles.find((entry) => entry.agentId === helperId)
      if (helper === undefined) { missing.push(helperId); continue }
      names.push(helper.title)
    }
  }
  return Object.freeze({ names: Object.freeze(names), missing: Object.freeze(missing) })
}
