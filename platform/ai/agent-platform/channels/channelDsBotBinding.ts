/**
 * 频道 → 旁路的 bot：**映射的唯一来源**。
 *
 * 用户 2026-12-04 定「频道用 DSH 那套作答」之后，回答的人不再是观潮自己的 agent，
 * 而是旁路子进程里的某个 bot。这一份只回答一个问题：**这个频道的话交给谁、按哪条会话算**。
 *
 * 三条口径：
 * - **默认不写死名字**：没有覆盖项时返回 `botName: undefined`，交给端口用它自己的默认
 *   （主 Bot 小道童一卦）。这样「默认是谁」只有一份定义，不在这里再抄一个字符串；
 * - **一个频道 = 一条会话**：`conversationKey` 就是频道 id。同一个频道里的不同聊天共用上下文
 *   （用户只有一个账号，够用）；要按聊天隔离时，这一处是唯一要动的地方；
 * - **覆盖按频道 id 存**：只存 bot 名，不存会话 id —— 会话由端口按 conversationKey 维护。
 */
export type ChannelDsBotBinding = {
  /** `undefined` = 用端口的默认 Bot；有值 = 这个频道指定交给它。 */
  botName?: string
  /** 一问一答的会话键：一个频道一条。 */
  conversationKey: string
}

export type ChannelDsBotOverrides = Readonly<Record<string, string>>

/** 覆盖表里只认非空字符串；空串按「没有覆盖」处理，别把别名写成空。 */
export function normalizeChannelDsBotOverrides(value: unknown): ChannelDsBotOverrides {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [channelId, botName] of Object.entries(value as Record<string, unknown>)) {
    if (typeof botName !== 'string') continue
    const trimmedBot = botName.trim()
    const trimmedChannel = channelId.trim()
    if (trimmedBot.length === 0 || trimmedChannel.length === 0) continue
    out[trimmedChannel] = trimmedBot
  }
  return out
}

/** 这一轮该交给谁：没有覆盖就是默认 Bot（`botName` 缺席），会话键永远是频道 id。 */
export function resolveChannelDsBotBinding(input: {
  channelId: string
  overrides?: ChannelDsBotOverrides
}): ChannelDsBotBinding {
  const botName = normalizeChannelDsBotOverrides(input.overrides)[input.channelId]
  return {
    ...(botName === undefined ? {} : { botName }),
    conversationKey: input.channelId
  }
}

/** 改一条覆盖（`null` = 删掉覆盖、回到默认）。返回新表，不改入参——映射的写入只走这一处。 */
export function withChannelDsBotOverride(
  overrides: ChannelDsBotOverrides,
  channelId: string,
  botName: string | null
): ChannelDsBotOverrides {
  const next: Record<string, string> = { ...normalizeChannelDsBotOverrides(overrides) }
  const name = botName?.trim() ?? ''
  if (name.length === 0) delete next[channelId]
  else next[channelId] = name
  return next
}
