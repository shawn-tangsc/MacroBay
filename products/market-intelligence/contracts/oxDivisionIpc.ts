import type { OxDivisionMember } from '@capabilities/event-watch/browser'

/**
 * 「丑牛事业部」成员名单的**只读** IPC（用户 2026-12-10：殿页面挂进应用时要有数据来源）。
 *
 * 只开一个方法：`members`。写（建/改状态/归档）全在主进程的生命周期里，渲染层拿不到——
 * 一个能改小弟状态的桥，等于把「谁在干什么」交给页面去编。
 */
export const OX_DIVISION_PRODUCT_ID = 'market-intelligence' as const

export const OX_DIVISION_IPC_METHODS = Object.freeze({
  members: 'oxDivision.members'
} as const)

/**
 * 读不到 ≠ 没有小弟：`unavailable` 带原因码，渲染层据此显示「读取失败」，
 * 空数组才代表「确实还没有小弟」。
 */
export type OxDivisionMembersIpcResult =
  | Readonly<{ state: 'available'; members: readonly OxDivisionMember[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: 'ox-division-members-unreadable' }>
