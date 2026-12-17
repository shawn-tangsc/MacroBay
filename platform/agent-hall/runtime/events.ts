/**
 * 殿的实时事件（B1）：事件只发 `{ maxSeq }`（写者提交之后）与 `{ revision }`（活动内存变化），
 * 壳收到后自己拉增量——事件里不塞行内容。
 *
 * 事件名是平台自己的（`agentHall.appended` / `agentHall.activity`），不是产品事件。
 * 主进程装配时注册 sender（把事件送到主窗口），产品主进程装配处只调 `emitAgentHallAppended` /
 * `emitAgentHallActivity`。
 */
export type AgentHallAppendedPayload = Readonly<{ maxSeq: number }>
export type AgentHallActivityPayload = Readonly<{ revision: number }>

type AgentHallEventSender = (event: 'appended' | 'activity', payload: unknown) => void

let sender: AgentHallEventSender | undefined

export function registerAgentHallEventSender(next: AgentHallEventSender | undefined): void {
  sender = next
}

export function emitAgentHallAppended(payload: AgentHallAppendedPayload): void {
  sender?.('appended', Object.freeze({ maxSeq: payload.maxSeq }))
}

export function emitAgentHallActivity(payload: AgentHallActivityPayload): void {
  sender?.('activity', Object.freeze({ revision: payload.revision }))
}
