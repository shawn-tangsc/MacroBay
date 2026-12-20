import type { OxDivisionMember } from './oxDivision'

/**
 * 「丑牛事业部」成员名单的**只读** IPC 契约（2026-12-20 随丑牛事业部读口归位 event-watch）。
 *
 * 方法 id 只在能力包写一次；产品 id 由产品注册接线保留，能力包不写产品名。
 */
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
