/**
 * **丑牛事业部**（用户 2026-12-10 定）：丑牛带的小弟都归一个固定分组，组长是丑牛。
 *
 * 两个字段**由创建入口自动带上，读者永远不手填**：
 * - `groupKey`：固定 `ox-division`（「丑牛事业部」）；
 * - `leadAgentId`：固定 `zodiac-ox`（丑牛）。
 *
 * 为什么把「自动」做进工厂而不是只写在注释里：手填就会有人填空、填错或忘了，而错的那条会静默
 * 散到别的组或外层——用户原话「不要乱七八糟的散落在外面」。这里连参数都不收这两个键。
 */
export const OX_DIVISION_GROUP_KEY = 'ox-division' as const
export const OX_DIVISION_LEAD_AGENT_ID = 'zodiac-ox' as const
export const OX_DIVISION_GROUP_TEXT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.oxDivision'

/** 一个小弟的三种状态：待命 / 干活中 / 已完成。 */
export const oxDivisionMemberStatuses = Object.freeze(['idle', 'working', 'done'] as const)
export type OxDivisionMemberStatus = (typeof oxDivisionMemberStatuses)[number]

export type OxDivisionMember = Readonly<{
  /** 小弟自己的身份（子代理 id）。 */
  memberId: string
  name: string
  /** 一句话职责。 */
  duty: string
  status: OxDivisionMemberStatus
  /** 所属分组：只可能是「丑牛事业部」。 */
  groupKey: typeof OX_DIVISION_GROUP_KEY
  /** 归属组长：只可能是丑牛。 */
  leadAgentId: typeof OX_DIVISION_LEAD_AGENT_ID
  /** 最近一次动作与时间（没有就是还没有动作）。 */
  lastActionAt?: string
  lastActionSummary?: string
}>

export type OxDivisionMemberInput = Readonly<{
  memberId: string
  name: string
  duty: string
  status?: OxDivisionMemberStatus
  lastActionAt?: string
  lastActionSummary?: string
}>

/**
 * 建一个小弟：**分组与组长由这一处填死**，调用方给不了第二个值。
 *
 * 空身份/空名字/空职责直接拒绝——没有身份的小弟归不了位，写进去只会成为外层的一行散账。
 */
export function createOxDivisionMember(input: OxDivisionMemberInput): OxDivisionMember {
  const memberId = input.memberId.trim()
  const name = input.name.trim()
  const duty = input.duty.trim()
  if (memberId === '' || name === '' || duty === '') throw new Error('ox-division-member-invalid')
  return Object.freeze({
    memberId,
    name,
    duty,
    status: input.status ?? 'idle',
    groupKey: OX_DIVISION_GROUP_KEY,
    leadAgentId: OX_DIVISION_LEAD_AGENT_ID,
    ...(input.lastActionAt === undefined ? {} : { lastActionAt: input.lastActionAt }),
    ...(input.lastActionSummary === undefined ? {} : { lastActionSummary: input.lastActionSummary })
  })
}

/** 这一个是不是本组的小弟：两个字段缺一不可（外层不许混进别人的小弟，也不许漏收）。 */
export function isOxDivisionMember(member: OxDivisionMember): boolean {
  return member.groupKey === OX_DIVISION_GROUP_KEY && member.leadAgentId === OX_DIVISION_LEAD_AGENT_ID
}
