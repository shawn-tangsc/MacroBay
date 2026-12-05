/**
 * DSH 会话里「这一轮到底跑完没有」——**只看结构事件，不看静默时长**（2026-12-05 真机证据）。
 *
 * 真会话日志里的三行（`bypass-embed/dsh-home/sessions/<会话目录>/session.v4.jsonl.zstd`）：
 * ```
 * {"type":"turn/start","seq":19,"data":{"turn":1}}
 * {"type":"assistant/message","seq":18,"data":{"turn":1,"message":{"content":[{"type":"text","text":"…"}]}}}
 * {"type":"turn/end","seq":20,"data":{"turn":1,"reason":{"kind":"completed"}}}
 * ```
 * 所以判据是三件事，缺一不可：
 * 1. 先记下**我们这一轮**的 turn 号（发送之后出现的那个 `turn/start`）；
 * 2. 等到 `turn/end` 且 `data.turn` 等于它——不等于就不算（上一轮的结尾会先到）；
 * 3. `reason.kind === 'completed'` 取本轮 `assistant/message` 的文本块；`error` 落具名失败；
 *    一直没有 `turn/end` 就是**超时**（第三档），绝不把「等到了但没跑完」说成成功。
 *
 * 这个文件不碰网络、不碰 DSH 客户端：事件按顺序喂进来，它只回答「现在是什么状态」。
 * 传输层（SSE `api/bot/session` 或 POST `session-page`）各自把事件读成 `DshSessionEvent` 即可，
 * 判据只有这一份——两份判据迟早会有一份把上一轮的文本当成这一轮的。
 */
export type DshSessionEvent = Readonly<{
  type: string
  seq?: number
  data?: Readonly<Record<string, unknown>>
}>

export type DshTurnOutcome =
  | Readonly<{ state: 'running'; turn?: number }>
  | Readonly<{ state: 'completed'; turn: number; text: string; toolCalls: readonly DshTurnToolCall[] }>
  | Readonly<{ state: 'failed'; turn: number; reason: string }>
  | Readonly<{ state: 'timed-out'; turn?: number }>

export type DshTurnToolCall = Readonly<{ name: string; callId: string | null }>

/** 从一条 `assistant/message` 事件里取出文本块（只取 `type:'text'`，reasoning 不算正文）。 */
export function assistantTextOf(event: DshSessionEvent): string {
  const content = (event.data?.message as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    const text = (block as { type?: unknown; text?: unknown })
    if (text.type === 'text' && typeof text.text === 'string') parts.push(text.text)
  }
  return parts.join('\n')
}

/**
 * 一路喂事件，得到这一次回合的终态。调用方每读到一批事件就喂一次；`turn/end` 到齐即可停下。
 *
 * `turn` 未定（还没看到 `turn/start`）时一律 `running`——**不许拿「最后一条 assistant 文本」冒充结果**：
 * 上一轮的文本在轮次开始前读得到，那正是最容易抓错的东西。
 */
export function readDshTurn(input: Readonly<{
  events: readonly DshSessionEvent[]
  /** 发送前已知的最大 turn；新回合的 turn 必须大于它（DSH 的 turn 是递增整数）。 */
  afterTurn: number
}>): DshTurnOutcome {
  const texts = new Map<number, string[]>()
  const tools = new Map<number, DshTurnToolCall[]>()
  let turn: number | undefined
  for (const event of input.events) {
    const data = event.data ?? {}
    if (event.type === 'turn/start') {
      const started = data.turn
      if (typeof started === 'number' && Number.isInteger(started) && started > input.afterTurn) turn = started
      continue
    }
    const eventTurn = typeof data.turn === 'number' && Number.isInteger(data.turn) ? data.turn : turn
    if (eventTurn === undefined) continue
    if (event.type === 'assistant/message') {
      const text = assistantTextOf(event)
      if (text !== '') texts.set(eventTurn, [...(texts.get(eventTurn) ?? []), text])
      continue
    }
    if (event.type === 'tool/call') {
      const name = typeof data.name === 'string' ? data.name : ''
      if (name === '') continue
      const callId = typeof data.callId === 'string' ? data.callId : null
      tools.set(eventTurn, [...(tools.get(eventTurn) ?? []), { name, callId }])
      continue
    }
    if (event.type === 'turn/end' && eventTurn === turn) {
      const reason = ((data.reason as { kind?: unknown } | undefined)?.kind)
      const kind = typeof reason === 'string' ? reason : 'unknown'
      if (kind !== 'completed') return { state: 'failed', turn: eventTurn, reason: kind }
      return { state: 'completed', turn: eventTurn, text: (texts.get(eventTurn) ?? []).join('\n'), toolCalls: tools.get(eventTurn) ?? [] }
    }
  }
  return turn === undefined ? { state: 'running' } : { state: 'running', turn }
}

/**
 * 终态 + 超时合成一个答复：调用方在 deadline 之前反复 `readDshTurn`，到点还没结束就是 `timed-out`。
 * 这是**唯一**的超时判据（按墙钟），不是「N 秒没动静就认输」那种猜法。
 */
export function readDshTurnWithDeadline(input: Readonly<{
  events: readonly DshSessionEvent[]
  afterTurn: number
  now: number
  deadline: number
}>): DshTurnOutcome {
  const outcome = readDshTurn({ events: input.events, afterTurn: input.afterTurn })
  if (outcome.state !== 'running') return outcome
  if (input.now < input.deadline) return outcome
  return { ...(outcome.turn === undefined ? {} : { turn: outcome.turn }), state: 'timed-out' }
}
