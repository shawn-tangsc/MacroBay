/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * **迟到回复的事件源**（2026-12-09）：频道发起的一次 dispatch 结束后，同一会话后来又产出了
 * 新的 bot 文本（典型：祖师爷先把活派给巳蛇、自己那一轮就结束了，巳蛇几秒后才写完）。
 *
 * 数据来源是 ds-bot 自己的实时流 `GET /api/bot/feed`（`feed.js:250`
 * `publish('message', { botId, sessionId, item })`）——**不自起第二个 DSH 连接、不轮询聊天记录**。
 *
 * ## 边界（四条，逐条可判）
 *
 * ```
 * ① 只认「由频道发起的会话」：sessionId → conversationKey 的映射只由端口在成功应答时登记；
 *    在 DSH 界面里自己跑的会话没有登记 ⇒ 不回调（绝不猜一个聊天发过去）。
 * ② 同一 turn 只回调一次：turnId 用条目里的 `seq`（真返回里稳定的那个），本地先记一份；
 *    渠道侧还有投递层去重兜底。
 * ③ 只取 bot 侧最终文本（`item.kind === 'bot'`），不发中间片段、不发工具输出。
 * ④ 回调抛错只落具名日志，不影响 dispatch 那条正常回复。
 * ```
 *
 * 频道侧入口是 `createChannelLateReplyDelivery(...).deliver`（`channelLateReply.ts`），
 * 这里只负责把事件交出去——**频道投递的唯一实现点仍是他们的 deliver()**。
 */

export type LateReplyEvent = Readonly<{ conversationKey: string; text: string; turnId: string }>

/** 频道会话登记表：sessionId（= bot id）→ conversationKey。只在内存，进程退出即清。 */
const channelSessions = new Map<string, string>()

/** 端口在**成功应答**时登记：这个会话是频道发起的那一个。 */
export function noteChannelConversation(input: { sessionId: string; conversationKey: string }): void {
  if (input.sessionId === '' || input.conversationKey === '') return
  channelSessions.set(input.sessionId, input.conversationKey)
}

/** 诊断/用例用：当前登记了几条。 */
export function channelSessionCount(): number {
  return channelSessions.size
}

export function forgetAllChannelConversations(): void {
  channelSessions.clear()
}

/** 从一条 `message` 事件里取出「可投递的 bot 文本」；不是 bot 侧文本就返回 null。 */
export function lateReplyOf(event: { sessionId?: unknown; item?: unknown }): { sessionId: string; text: string; seq: number } | null {
  const sessionId = typeof event.sessionId === 'string' ? event.sessionId : ''
  if (sessionId === '') return null
  const item = event.item as Record<string, unknown> | undefined
  if (item === undefined || item === null) return null
  if (item.kind !== 'bot') return null
  const text = typeof item.text === 'string' ? item.text : ''
  if (text.trim().length === 0) return null
  const seq = typeof item.seq === 'number' && Number.isInteger(item.seq) ? item.seq : -1
  return { sessionId, text, seq }
}

export type LateReplyWatcher = {
  /** 喂一条已解析的 feed 事件（测试与真实 SSE 都走它）。 */
  onFeedEvent: (event: { type: string; data: unknown }) => Promise<void>
}

export function createLateReplyWatcher(deps: {
  deliver: (event: LateReplyEvent) => Promise<unknown>
  log?: (event: string, fields?: Record<string, unknown>) => void
}): LateReplyWatcher {
  const deliveredTurns = new Set<string>()
  return {
    async onFeedEvent(event) {
      if (event.type !== 'message') return
      const parsed = lateReplyOf(event.data as { sessionId?: unknown; item?: unknown })
      if (parsed === null) return
      const conversationKey = channelSessions.get(parsed.sessionId)
      // ① 不是频道发起的会话 → 一条都不发（不猜聊天）。
      if (conversationKey === undefined) return
      // seq 是稳定身份；没有 seq 的老形态用文本指纹兜底，绝不用随机数（否则同一轮会被当成两轮）。
      const turnId = parsed.seq >= 0 ? `seq:${parsed.seq}` : `text:${parsed.text.length}:${parsed.text.slice(0, 32)}`
      // ② 源头先按 turn 去重：渠道侧还有投递层去重兜底。
      if (deliveredTurns.has(`${parsed.sessionId}:${turnId}`)) return
      deliveredTurns.add(`${parsed.sessionId}:${turnId}`)
      try {
        await deps.deliver({ conversationKey, text: parsed.text, turnId })
      } catch (error) {
        // ④ 回调抛错只留日志，不影响主流程。
        deps.log?.('bypass.channel-late-reply-failed', {
          turnId,
          reason: error instanceof Error ? error.message : String(error)
        })
      }
    }
  }
}

/** 把 SSE 文本切成 `{ id?, type, data }`；跨块的不完整帧留在 `rest` 里等下一块。 */
export function parseSseChunk(buffer: string): {
  events: Array<{ id?: string; type: string; data: unknown }>
  rest: string
} {
  const events: Array<{ id?: string; type: string; data: unknown }> = []
  const parts = buffer.split('\n\n')
  const rest = parts.pop() ?? ''
  for (const frame of parts) {
    let type = 'message'
    let id: string | undefined
    const dataLines: string[] = []
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) type = line.slice('event:'.length).trim()
      else if (line.startsWith('id:')) id = line.slice('id:'.length).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice('data:'.length).trim())
    }
    if (dataLines.length === 0) continue
    try {
      events.push({ ...(id === undefined ? {} : { id }), type, data: JSON.parse(dataLines.join('\n')) as unknown })
    } catch {
      // 解析不了就跳过这一帧（feed 是实时流，坏帧不该拖垮整个订阅）。
    }
  }
  return { events, rest }
}

/**
 * 断线后的等待：**正常轮换（流正常结束）立刻重连**，只有真错误才退避。
 *
 * 2026-12-09 真机：feed 服务端每 6 秒主动轮换一次（`feed.js` MAX_LIFETIME_MS=6000），
 * 而我们原来读到 done 就睡 30 秒 → 每 36 秒只有约 6 秒连着，断档里的回复全丢
 * （巳蛇写完、祖师爷第二次发言，手机上什么都没收到）。
 */
export function feedReconnectDelayMs(input: { endedCleanly: boolean }): number {
  return input.endedCleanly ? 0 : 30_000
}

/** 重连时带上的补段参数：`?after=<最后一条帧的 id>`。没有 id 就不带（首连/坏流）。 */
export function feedResumeQuery(lastEventId: string | null): string {
  if (lastEventId === null || lastEventId.trim() === '') return ''
  return `?after=${encodeURIComponent(lastEventId.trim())}`
}
