/**
 * 框架无关能力门面：一次调用并拿终态。
 *
 * 产品与壳只从这里取能力；今天内部委托当前提供方（`frameworks/dsh`）。
 * 本批只收口纯类型：签名从已有端口原样搬，不新增能力、不改行为；
 * 正式契约等第二个真框架接入再写。
 */
export type {
  DshFreshPartOutcome as FreshPartOutcome,
  DshInvocationPort as InvocationPort,
  DshInvocationResult as InvocationResult
} from '../frameworks/dsh/dshInvocationPort'
export type { DshInvocationOutcome as InvocationOutcome } from '../frameworks/dsh/dshInvocationOutcome'
export { createDshHttpTransport } from '../frameworks/dsh/dshHttpTransport'
export { createDshInvocationPort } from '../frameworks/dsh/dshInvocationPort'
