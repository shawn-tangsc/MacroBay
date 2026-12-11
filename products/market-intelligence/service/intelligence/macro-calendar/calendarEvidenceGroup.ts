import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

import { agentRoles, deputyRoles } from '../../../contracts/agentRoles'
import {
  buildGroupName, buildGroupRequestGoal, groupMemberNames, parseGroupReply
} from '../askbot/publishGroupRequest'

/**
 * **一件事一个群**在日历取证线上的落点（用户 2026-12-11）：只给读者**手动派**的那一条建群。
 *
 * 三条边界：
 * 1. **旁路**：建群失败/回执解析不出，只是「群未建·原因」，**绝不把一次已经落库的取证判成失败**；
 * 2. **只借协议**：`GROUP:` 回执与「请建群」的目标句一律走 `publishGroupRequest` 那一处实现，
 *    本模块不另写一套前缀/解析；
 * 3. **不碰队列、不碰落库**：它只负责「请主 Bot 建群 → 解析群名 → 返回三态」，写 `group_name` 由调用方做。
 */
export const CALENDAR_EVIDENCE_GROUP_PREFIX = '取证·'

/**
 * 取证群的开群范围（用户 2026-12-12 定，Chief 转达）：
 *
 * - 读者手动派的那几条（详情行尾查询、顶部「补今天缺的」）**一任务一群**，不受这里影响；
 * - 后台自动每 10 分钟一拍**默认不建群**：群里没有活人在交接，一小时六拍会把侧栏撑满。
 *
 * 要开就改这一处（false → true），不许散在各个分支里；改开之后还需要给那一拍注入建群口，
 * 否则 `requestGroup` 不存在，只会落一行 `groups-not-available` 日志。
 */
export const calendarEvidenceGroupPolicy = Object.freeze({ groupsForScheduledBackfill: false })

/** 请主 Bot 建群用的入口（与巳蛇同一个形状）。 */
export type EvidenceGroupAskBot = (input: Readonly<{ goal: string }>) => Promise<AskOtherResult>

export type EvidenceGroupRequest =
  | Readonly<{ state: 'created'; groupName: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>
  | Readonly<{ state: 'not-requested' }>

/**
 * 群成员：宿主 ＋ 丑牛 ＋ 它名下的取证小弟（名字从角色表取，**这里不出现任何名字字面量**）。
 * 丑牛的 zodiacKey 是 `zodiac-ox`；小弟名单从 `deputyRoles` 里「跟随丑牛」的那些派生。
 */
export function evidenceGroupMembers(): Readonly<{ names: readonly string[]; missing: readonly string[] }> {
  return groupMemberNames({
    ownerAgentId: 'zodiac-ox',
    helperAgentIds: deputyRoles.filter((role) => role.ownerAgentId === 'zodiac-ox').map((role) => role.agentId)
  })
}

/** 群名：`取证·<事件名里的中文前 12 字>`；拿不到中文标题就用时分兜底（不许出现 uuid 或英文长串）。 */
export function evidenceGroupNameOf(eventName: string | undefined, nowMs: number): string {
  return buildGroupName({ ...(eventName === undefined ? {} : { materialTitle: eventName }),
    now: nowMs, namePrefix: CALENDAR_EVIDENCE_GROUP_PREFIX })
}

/**
 * 请主 Bot 建群。**没接入口就是 `not-requested`**（装配处没接线不算失败，也不建群）。
 * 只认整行 `GROUP:<群名>`：解析不出、抛错、超时一律 `unavailable`，理由带出来给记录用。
 */
export async function requestEvidenceGroup(input: Readonly<{
  askBot?: EvidenceGroupAskBot
  eventName?: string
  nowMs: number
  timeoutMs?: number
  /** 用例注入一张缺角色的表。 */
  roles?: Parameters<typeof groupMemberNames>[0] extends infer T ? T extends { roles?: infer R } ? R : never : never
}>): Promise<EvidenceGroupRequest> {
  if (input.askBot === undefined) return Object.freeze({ state: 'not-requested' })
  const members = groupMemberNames({
    ownerAgentId: 'zodiac-ox',
    helperAgentIds: deputyRoles.filter((role) => role.ownerAgentId === 'zodiac-ox').map((role) => role.agentId),
    ...(input.roles === undefined ? {} : { roles: input.roles })
  })
  const groupName = evidenceGroupNameOf(input.eventName, input.nowMs)
  const timeoutMs = input.timeoutMs ?? 30_000
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const reply = await Promise.race([
      input.askBot({ goal: buildGroupRequestGoal(groupName, members.names) }),
      new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), timeoutMs); timer.unref?.() })
    ])
    if (reply === 'timeout') return Object.freeze({ state: 'unavailable', reason: 'timeout' })
    /**
     * 平台入口没答成：**原因照原样带出来**（`quota-exceeded` / `chain-too-deep` / `invoke-failed` /
     * `ask-bot-unavailable`），殿行与日志据此能说清是哪一条，不许都写成「回执解析不出」。
     */

    if (typeof reply === 'object' && reply !== null && 'ok' in reply && reply.ok === false) {
      return Object.freeze({ state: 'unavailable', reason: String(reply.code) })
    }
    const text = typeof reply === 'object' && reply !== null && 'text' in reply ? String(reply.text) : ''
    const parsed = parseGroupReply(text)
    return parsed === null
      ? Object.freeze({ state: 'unavailable', reason: 'group-reply-missing' })
      : Object.freeze({ state: 'created', groupName: parsed })
  } catch (error) {
    return Object.freeze({ state: 'unavailable', reason: error instanceof Error ? error.message.slice(0, 80) : 'threw' })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** 丑牛与它的小弟名（读口用；名字只从角色表取）。 */
export function evidenceGroupMemberTitles(): readonly string[] {
  const ox = agentRoles.find((role) => role.zodiacKey === 'zodiac-ox')
  const helpers = deputyRoles.filter((role) => role.ownerAgentId === 'zodiac-ox').map((role) => role.title)
  return Object.freeze([...(ox === undefined ? [] : [ox.title]), ...helpers])
}
