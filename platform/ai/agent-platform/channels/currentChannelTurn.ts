/**
 * 频道回合的**在飞登记**（2026-12-10）。
 *
 * 解决一件事：`ask_bot` 这类「在一轮回答里再派一件给别的角色」的工具，必须**在被调用那一刻**
 * 拿到这一单的 origin（哪条频道会话），否则 45 秒后结果回来时只能拿 sessionId 反查——
 * 而一只 bot 只服务一个会话、却服务多条聊天，反查必然是 ambiguous（`6606da5b7`）。
 *
 * 口径与迟到回复同一条：**不猜**。同时在飞的回合多于一条时返回 null，
 * 宁可这一单不做直投，也不投到「最像的那条」。
 *
 * 只在内存：进程退出即清。清空之后工具拿不到 origin，是**如实返回 null**，不是编一个。
 */
export type InFlightChannelTurn = Readonly<{
  conversationKey: string
  dispatchId: string
  /**
   * 发起这次调用的那只 bot 的会话 id（= 频道里答话的那只）。
   * 2026-12-10 真机：`ask_bot` 只把 dispatchId 交出去，工作流那边却要「发起会话」的
   * sessionId 才肯往下走，于是每一单都在 6 毫秒内回 caller-context-missing。
   * 这一个字段就是那一刻**本来就有**、只是没登记的同一件事，不是猜出来的。
   */
  sessionId?: string
  startedAt: number
}>

const inFlight = new Map<string, { conversationKey: string; sessionId?: string; startedAt: number }>()

/** 派发开始问答案之前登记（dispatchId 是那次派发自己的 id，同一会话串行也各不相同）。 */
export function beginChannelTurn(input: { dispatchId: string; conversationKey: string; sessionId?: string; now?: number }): void {
  if (input.dispatchId === '' || input.conversationKey === '') return
  inFlight.set(input.dispatchId, {
    conversationKey: input.conversationKey,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    startedAt: input.now ?? Date.now()
  })
}

/** 这一轮答完（成功或失败）就销账——失败也要销，否则表里留一条永远「在飞」。 */
export function endChannelTurn(dispatchId: string): void {
  inFlight.delete(dispatchId)
}

/**
 * 恰好一个在飞回合才给：工具据此记住 origin。
 * 0 条（不在频道里调、或重启后）与多条（同时有好几个聊天在等）都返回 null。
 */
export function soleInFlightChannelTurn(): InFlightChannelTurn | null {
  if (inFlight.size !== 1) return null
  const entry = [...inFlight][0]
  if (entry === undefined) return null
  const [dispatchId, turn] = entry
  return {
    conversationKey: turn.conversationKey,
    dispatchId,
    ...(turn.sessionId === undefined ? {} : { sessionId: turn.sessionId }),
    startedAt: turn.startedAt
  }
}

/** 诊断/用例用。 */
export function inFlightChannelTurnCount(): number {
  return inFlight.size
}

export function forgetInFlightChannelTurns(): void {
  inFlight.clear()
}
