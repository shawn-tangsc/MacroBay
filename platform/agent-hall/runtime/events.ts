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
export type AgentHallStreamPayload = Readonly<{ maxSeq: number }>

/** 流水推送：合并节流后只发 `{ maxSeq }`（写者同一次批次多条也只发一次），渲染层收到后自己重拉。 */
export function parseAgentHallStream(raw: unknown): AgentHallStreamPayload | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const maxSeq = (raw as { maxSeq?: unknown }).maxSeq
  if (typeof maxSeq !== 'number' || !Number.isSafeInteger(maxSeq) || maxSeq <= 0) return undefined
  return Object.freeze({ maxSeq })
}

/** 载荷形状不对就整条丢掉（读方不许因为一条畸形载荷去「全量重读」）。 */
export function parseAgentHallAppended(raw: unknown): AgentHallAppendedPayload | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const maxSeq = (raw as { maxSeq?: unknown }).maxSeq
  if (typeof maxSeq !== 'number' || !Number.isSafeInteger(maxSeq) || maxSeq <= 0) return undefined
  return Object.freeze({ maxSeq })
}

export function parseAgentHallActivity(raw: unknown): AgentHallActivityPayload | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const revision = (raw as { revision?: unknown }).revision
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision <= 0) return undefined
  return Object.freeze({ revision })
}

type AgentHallEventSender = (event: 'appended' | 'activity' | 'stream', payload: unknown) => void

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

export function emitAgentHallStream(payload: AgentHallStreamPayload): void {
  sender?.('stream', Object.freeze({ maxSeq: payload.maxSeq }))
}
