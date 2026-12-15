/**
 * **丑牛事业部**（用户 2026-12-10 定）：丑牛带的小弟都归一个固定分组，组长是丑牛。
 *
 * 两个字段**由创建入口自动带上，读者永远不手填**：
 * - `groupKey`：固定 `ox-division`（「丑牛事业部」）；
 * - `leadAgentId`：固定 `zodiac-ox`（丑牛）。
 *
 * 为什么把「自动」做进工厂而不是只写在注释里：手填就会有人填空、填错或忘了，而错的那条会静默
 * 散到别的组或外层——用户原话「不要乱七八糟的散落在外面」。这里连参数都不收这两个键。
 *
 * 生命周期口径（Chief 2026-12-10 派，用户批准）：单次任务 60 秒超时；失败每小时重试、每条最多
 * 6 次；全局同时最多 2 个在跑（第三个排队）；30 天无动作 → 标「已归档」，组内折叠灰行，**不删**。
 * 上限与间隔只在这个常量里定义一处，作业、存储与殿三处都引它。
 */
export const OX_DIVISION_GROUP_KEY = 'ox-division' as const
export const OX_DIVISION_LEAD_AGENT_ID = 'zodiac-ox' as const
export const OX_DIVISION_GROUP_TEXT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.oxDivision'

/**
 * 一个小弟的五种状态：待命 / 干活中 / 已完成 / 已放弃 / 已归档。
 *
 * `abandoned`（已放弃）是**这一条任务**的终态：试满 6 次仍没成，不再自动派；`archived`（已归档）
 * 是**这一条小弟**的归宿：30 天没动作，留在组里折叠成灰行，不删。两者分开，因为一个说的是
 * 「别自动再来」，另一个说的是「没人用它了」。
 */
export const oxDivisionMemberStatuses = Object.freeze(['idle', 'working', 'done', 'abandoned', 'archived'] as const)
export type OxDivisionMemberStatus = (typeof oxDivisionMemberStatuses)[number]

export const oxDivisionLifecyclePolicy = Object.freeze({
  /** 单次任务：超过就中止并按失败处理（60 秒是读能力上限，不是随意值）。 */
  taskTimeoutMs: 60_000,
  /** 失败之后隔多久再派：每小时一次。 */
  retryIntervalMs: 60 * 60 * 1_000,
  /** 同一条任务最多试几次：用满即标「已放弃」，第 7 次不再派。 */
  maximumAttempts: 6,
  /** 全局同时最多几个在跑：第三个排队，不并行。 */
  maximumConcurrent: 2,
  /** 多久没动作算归档：30 天，标归档而不是删。 */
  archiveAfterIdleMs: 30 * 24 * 60 * 60 * 1_000
} as const)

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
  /** 建这条小弟的时刻（规范 UTC）。 */
  createdAt: string
  /**
   * 这一个小弟负责的任务键。**同一任务再来就复用这一条**，不每拍新建一个小弟
   * （Chief 2026-12-10 判据⑤）。没有任务键的小弟是「没有活的空位」。
   */
  taskKey?: string
  /** 这条任务已经试过几次（含正在跑的这一次）。 */
  attempts: number
  /**
   * **这一只当下在领的活**（用户 2026-12-13：小弟不该一活一只）。一只成员可以同时有多条在飞，
   * 「在干几条」＝这个数组的长度，不许拿成员只数当在干数。结算一条就从这里移除一条。
   */
  activeTasks?: readonly string[]
  /** 下一次可以再派的时刻（失败后一小时）；没有就是随时可派。 */
  nextAttemptAt?: string
  /** 最近一次动作与时间（没有就是还没有动作）。 */
  lastActionAt?: string
  /** 最近一次动作的**文案键**（不是句子）：可见文案零字面量，句子在 i18n 里。 */
  lastActionKey?: string
  lastActionParams?: Readonly<Record<string, string | number>>
  /** 归档时刻：有它就说明「这条小弟留在组里折叠灰显」，不是被删了。 */
  archivedAt?: string
}>

export type OxDivisionMemberInput = Readonly<{
  memberId: string
  name: string
  duty: string
  createdAt: string
  status?: OxDivisionMemberStatus
  taskKey?: string
  attempts?: number
  activeTasks?: readonly string[]
  nextAttemptAt?: string
  lastActionAt?: string
  lastActionKey?: string
  lastActionParams?: Readonly<Record<string, string | number>>
  archivedAt?: string
}>

/**
 * 建一个小弟：**分组与组长由这一处填死**，调用方给不了第二个值。
 *
 * 空身份/空名字/空职责/空建仓时刻直接拒绝——没有身份的小弟归不了位，写进去只会成为外层的一行散账；
 * 状态必须是闭集里的一个（自由文本会一路漏到界面）。
 */
export function createOxDivisionMember(input: OxDivisionMemberInput): OxDivisionMember {
  const memberId = input.memberId.trim()
  const name = input.name.trim()
  const duty = input.duty.trim()
  if (memberId === '' || name === '' || duty === '' || input.createdAt.trim() === '') {
    throw new Error('ox-division-member-invalid')
  }
  const status = input.status ?? 'idle'
  if (!(oxDivisionMemberStatuses as readonly string[]).includes(status)) {
    throw new Error('ox-division-member-invalid')
  }
  const attempts = input.attempts ?? 0
  if (!Number.isInteger(attempts) || attempts < 0) throw new Error('ox-division-member-invalid')
  const activeTasks = [...new Set((input.activeTasks ?? []).map((taskKey) => taskKey.trim())
    .filter((taskKey) => taskKey !== ''))]
  return Object.freeze({
    memberId,
    name,
    duty,
    status,
    groupKey: OX_DIVISION_GROUP_KEY,
    leadAgentId: OX_DIVISION_LEAD_AGENT_ID,
    createdAt: input.createdAt,
    attempts,
    activeTasks: Object.freeze(activeTasks),
    ...(input.taskKey === undefined ? {} : { taskKey: input.taskKey }),
    ...(input.nextAttemptAt === undefined ? {} : { nextAttemptAt: input.nextAttemptAt }),
    ...(input.lastActionAt === undefined ? {} : { lastActionAt: input.lastActionAt }),
    ...(input.lastActionKey === undefined ? {} : { lastActionKey: input.lastActionKey }),
    ...(input.lastActionParams === undefined ? {} : { lastActionParams: Object.freeze({ ...input.lastActionParams }) }),
    ...(input.archivedAt === undefined ? {} : { archivedAt: input.archivedAt })
  })
}

/** 这一个是不是本组的小弟：两个字段缺一不可（外层不许混进别人的小弟，也不许漏收）。 */
export function isOxDivisionMember(member: OxDivisionMember): boolean {
  return member.groupKey === OX_DIVISION_GROUP_KEY && member.leadAgentId === OX_DIVISION_LEAD_AGENT_ID
}

/**
 * 最近一次动作的**文案键**（句子在 `text/pages/workLog.ts`，两语各一份）。
 *
 * 放在契约而不是存储模块：渲染层要用它解析句子，而存储模块依赖 `node:crypto`——
 * 渲染层从那里取键，等于把 Node 内置模块拖进界面。
 */
export const oxDivisionLastActionKeys = Object.freeze({
  done: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastDone',
  failed: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastFailed',
  timeout: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastTimeout',
  gaveUp: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastGaveUp',
  archived: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastArchived',
  revived: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastRevived'
})

/** 组内顺序：干活中 → 待命 → 已完成 → 已放弃 → 已归档（只此一处）。 */
export const oxDivisionStatusRank: Readonly<Record<OxDivisionMemberStatus, number>> = Object.freeze({
  working: 0,
  idle: 1,
  done: 2,
  abandoned: 3,
  archived: 4
})

/** 同状态按最近动作倒序，再按 id 定序（稳定）：殿与情报页那块用同一份。 */
export function compareOxDivisionMembers(left: OxDivisionMember, right: OxDivisionMember): number {
  return oxDivisionStatusRank[left.status] - oxDivisionStatusRank[right.status]
    || (right.lastActionAt ?? '').localeCompare(left.lastActionAt ?? '')
    || left.memberId.localeCompare(right.memberId)
}

/** 这条小弟此刻能不能被派活（待命、没用满次数、到了重试时刻、没归档）。 */
export function isOxDivisionMemberDispatchable(member: OxDivisionMember, nowMs: number): boolean {
  if (!isOxDivisionMember(member)) return false
  if (member.status !== 'idle') return false
  if (member.attempts >= oxDivisionLifecyclePolicy.maximumAttempts) return false
  const due = member.nextAttemptAt === undefined ? Number.NaN : Date.parse(member.nextAttemptAt)
  return Number.isNaN(due) || due <= nowMs
}
