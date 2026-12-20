/**
 * 「丑牛事业部」成员名单只读 IPC 的产品侧接线常量（2026-12-20 方法名契约归位 event-watch）。
 *
 * 方法名与结果类型只在能力包 `capabilities/event-watch/contracts/oxDivisionIpc.ts` 写一次；
 * 产品 id 属于产品注册接线，留在这里。
 */
export {
  OX_DIVISION_IPC_METHODS,
  type OxDivisionMembersIpcResult
} from '@capabilities/event-watch/browser'

export const OX_DIVISION_PRODUCT_ID = 'market-intelligence' as const
