import {
  OX_DIVISION_LEAD_AGENT_ID, isOxDivisionMember, type OxDivisionMember, type OxDivisionMemberStatus
} from '../../../../contracts/oxDivision'
import type { WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'

/**
 * 殿的分组切分（用户 2026-12-10）：「丑牛事业部」是一个**容器**，丑牛本人是组长，
 * 它的小弟按条目列在组内；丑牛的动作记录挂在这个组里，**外层一条都不留**。
 *
 * 这里只有纯判定，React 不参与，所以「谁进组、谁留外层、怎么排、归档的放哪」都能单测：
 * - 进组：`actorKey === 丑牛` 的动作行；两个字段都对的小弟（分组＝丑牛事业部、组长＝丑牛）；
 * - 外层：其余生肖的动作行（**一条丑牛的行都不许在外面**，用户原话「不要乱七八糟的散落在外面」）；
 * - 小弟排序：干活中 → 待命 → 已完成 → 已放弃；同状态按最近动作时间倒序；再按 id 定序（稳定）；
 * - **已归档的挪到单独的 `archivedMembers`**：在组里折叠灰显，不是删（判据④）。归档的排在后面。
 */
export type HallDivision = Readonly<{
  leadAgentId: typeof OX_DIVISION_LEAD_AGENT_ID
  /** 组内还在用的小弟（已过滤掉别组、并排好序；不含已归档）。 */
  members: readonly OxDivisionMember[]
  /** 已归档的小弟：组内折叠灰显，不删（30 天无动作由存储那一侧标）。 */
  archivedMembers: readonly OxDivisionMember[]
  /** 丑牛自己的动作行（按原顺序：最近发生在前）。 */
  items: readonly WorkLogListItem[]
}>

export type HallRowSplit = Readonly<{
  division: HallDivision
  /** 外层列表：只有别的生肖的动作。 */
  outer: readonly WorkLogListItem[]
}>

const statusRank: Readonly<Record<OxDivisionMemberStatus, number>> = Object.freeze({
  working: 0,
  idle: 1,
  done: 2,
  abandoned: 3,
  archived: 4
})

export function splitHallRows(
  items: readonly WorkLogListItem[],
  members: readonly OxDivisionMember[]
): HallRowSplit {
  const divisionItems: WorkLogListItem[] = []
  const outer: WorkLogListItem[] = []
  for (const item of items) {
    if (item.actorKey === OX_DIVISION_LEAD_AGENT_ID) divisionItems.push(item)
    else outer.push(item)
  }
  // 别组成员的两个字段都不对：混进来就是「散落」，这一处过滤掉（判据②）。
  const mine = members.filter(isOxDivisionMember)
  const ordered = [...mine].sort((left, right) => statusRank[left.status] - statusRank[right.status]
    || (right.lastActionAt ?? '').localeCompare(left.lastActionAt ?? '')
    || left.memberId.localeCompare(right.memberId))
  return Object.freeze({
    division: Object.freeze({
      leadAgentId: OX_DIVISION_LEAD_AGENT_ID,
      members: Object.freeze(ordered.filter((member) => member.status !== 'archived')),
      archivedMembers: Object.freeze(ordered.filter((member) => member.status === 'archived')),
      items: Object.freeze(divisionItems)
    }),
    outer: Object.freeze(outer)
  })
}
