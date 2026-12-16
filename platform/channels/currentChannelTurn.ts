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
/**
 * 这一轮读者问的是哪条推送（2026-12-11 真机）：引用解析成功、原文也在，但派活时没人把它交出去。
 * 数据只在解密后的这一轮里出现过一次，用完就丢——所以要在那一轮把它登记下来，
 * `ask_bot` 才能在**调用那一刻**读到它来拼素材块（不是扫 goal、不是让模型逐字抄）。
 *
 * `text` 是**当时那条推送的正文**（来源查到时取推送记录的渲染文本，查不到时取 Telegram 给的引用原文）。
 */
export type ChannelTurnMaterial = Readonly<{
  /** 被引用那条的正文（来源查到时是推送正文；查不到时是 Telegram 给的引用原文）。 */
  text: string
  /** 被引用那条的标题（只有「来源查得到且记录里带标题」才有；查不到就不给，不猜）。 */
  title?: string
  /** 来源角色（查得到才有）；查不到也不影响当素材用。 */
  sourceAgentId?: string
  sourceAgentName?: string
  /** 那条推送发出去的时刻（查得到才有）。 */
  sentAt?: string
  /**
   * 那条推送对应的素材 id（2026-12-14：推送记录里存了结构化 itemId，入站直接带出来）。
   * 拿不到就没有这个键——此时才回落到从文本里认 `素材 id：` 那行，不猜。
   */
  itemId?: string
  /** 这段素材是怎么来的：解析到推送记录 / 只有引用原文。 */
  lookup: 'push-record' | 'not-recorded' | 'missing'
}>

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
  /** 这一轮读者引用的是哪条推送的内容（没有引用就是 undefined）。 */
  material?: ChannelTurnMaterial
}>

type TurnEntry = { conversationKey: string; sessionId?: string; startedAt: number; material?: ChannelTurnMaterial }

const inFlight = new Map<string, TurnEntry>()

/** 派发开始问答案之前登记（dispatchId 是那次派发自己的 id，同一会话串行也各不相同）。 */
export function beginChannelTurn(input: { dispatchId: string; conversationKey: string; sessionId?: string; now?: number }): void {
  if (input.dispatchId === '' || input.conversationKey === '') return
  inFlight.set(input.dispatchId, {
    conversationKey: input.conversationKey,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    startedAt: input.now ?? Date.now()
  })
}

/**
 * 把这一轮的被引用原文登记到在飞记录上（coordinator 解析完回复上下文后调一次）。
 * 空正文不登记：没有内容的素材比没有更糟——它会让人以为「素材给了」。
 */
export function attachChannelTurnMaterial(dispatchId: string, material: ChannelTurnMaterial): void {
  if (material.text.trim().length === 0) return
  const entry = inFlight.get(dispatchId)
  if (entry === undefined) return
  entry.material = material
}

/** `ask_bot` 用：当前这一轮（恰好一个在飞）的素材；没有引用、或同时在飞多条 → null。 */
export function currentChannelTurnMaterial(): ChannelTurnMaterial | null {
  const turn = soleInFlightChannelTurn()
  return turn?.material ?? null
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
    startedAt: turn.startedAt,
    ...(turn.material === undefined ? {} : { material: turn.material })
  }
}

/** 这一轮还在不在飞（失败回报要等它答完再投，别抢在「已经安排」前面）。 */
export function isChannelTurnInFlight(dispatchId: string): boolean {
  return dispatchId !== '' && inFlight.has(dispatchId)
}

/** 诊断/用例用。 */
export function inFlightChannelTurnCount(): number {
  return inFlight.size
}

export function forgetInFlightChannelTurns(): void {
  inFlight.clear()
}
