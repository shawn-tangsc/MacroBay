/**
 * 频道 → 旁路 bot 的路由：**唯一来源**。
 *
 * 用户 2026-12-04 定「频道用 DSH 那套作答」；架构师 2026-12-05 审出两条必须改，都在这里：
 *
 * 1. **会话键不许用 channelId**：频道会话本来是按聊天隔离的（`providerConversationKey` 派生的
 *    `conversationHash`）。用 channelId 会让同一个频道里的私聊与群聊共用一条 bot 会话、互相看到上下文。
 *    这里只接受 `conversationHash`；拿不到就**不接桥**（回本地），不拿一个会串话的键凑合。
 * 2. **每个频道能切回本地**：桥是新的，频道是验过能用的。关掉开关就回到本地 agent，
 *    不必整体回滚发版。
 *
 * 默认：没配置过的频道 → 走旁路（用户要求接）、会话键用它的 conversationHash。
 * 覆盖只按频道 id 存，两种：`local: true`（回本地）与 `botName`（这个频道指定哪个 bot）。
 * 不在这里写死「小道童一卦」——默认 bot 由端口那一份定义。
 */
export type ChannelDsBotRoute = Readonly<{
  /** 关掉 = 这个频道回到本地 agent（今天的行为）。 */
  local?: boolean
  /** 这个频道指定交给哪个 bot；缺席＝默认主 Bot（由调用方传入的那一个，见 `defaultBotName`）。 */
  botName?: string
  /**
   * 这条频道的消息允许驱动一个**能执行命令/写文件**的 bot。
   * **默认 false**（不写就是 false）：公网入口默认不开执行，要用户逐频道打开。
   */
  execAllowed?: boolean
}>

export type ChannelDsBotConfig = Readonly<Record<string, ChannelDsBotRoute>>

export type ChannelDsBotDecision =
  | Readonly<{ kind: 'local'; reason?: 'switch-off' | 'no-conversation-key' }>
  | Readonly<{ kind: 'dsbot'; conversationKey: string; botName?: string; execAllowed: boolean }>

export function normalizeChannelDsBotConfig(value: unknown): ChannelDsBotConfig {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, ChannelDsBotRoute> = {}
  for (const [channelId, route] of Object.entries(value as Record<string, unknown>)) {
    const id = channelId.trim()
    if (id.length === 0 || route === null || typeof route !== 'object' || Array.isArray(route)) continue
    const record = route as Record<string, unknown>
    const botName = typeof record.botName === 'string' ? record.botName.trim() : ''
    const local = record.local === true
    const execAllowed = record.execAllowed === true
    if (!local && !execAllowed && botName.length === 0) continue
    out[id] = {
      ...(local ? { local: true as const } : {}),
      ...(botName.length === 0 ? {} : { botName }),
      ...(execAllowed ? { execAllowed: true as const } : {})
    }
  }
  return out
}

/**
 * 这一轮交给谁。
 *
 * `conversationHash` 是唯一的会话键来源；它是空的时候**回本地**而不是拼一个 `channelId`——
 * 串话比少接一次桥坏得多。
 */
export function decideChannelDsBotRoute(input: {
  channelId: string
  conversationHash: string | null
  config?: ChannelDsBotConfig
  /**
   * 没配置 botName 的频道用哪个 bot（用户 2026-12-05：默认「小道童一卦」）。
   * 名字由调用方传入而不是写死在这里：它属于旁路那一份花名册，写第二份就是两个名字。
   */
  defaultBotName?: string
}): ChannelDsBotDecision {
  const route = normalizeChannelDsBotConfig(input.config)[input.channelId]
  if (route?.local === true) return { kind: 'local', reason: 'switch-off' }
  const conversationKey = input.conversationHash?.trim() ?? ''
  if (conversationKey.length === 0) return { kind: 'local', reason: 'no-conversation-key' }
  const botName = route?.botName ?? input.defaultBotName?.trim()
  return {
    kind: 'dsbot',
    conversationKey,
    ...(botName === undefined || botName.length === 0 ? {} : { botName }),
    execAllowed: route?.execAllowed === true
  }
}

/** 改一个频道的开关（`null` = 删掉这条覆盖、回到默认「走旁路」）。不改入参。 */
export function withChannelDsBotLocal(
  config: ChannelDsBotConfig,
  channelId: string,
  local: boolean | null
): ChannelDsBotConfig {
  const next: Record<string, ChannelDsBotRoute> = { ...normalizeChannelDsBotConfig(config) }
  const current = next[channelId] ?? {}
  if (local === null) {
    const { local: _drop, ...rest } = current
    if (Object.keys(rest).length === 0) delete next[channelId]
    else next[channelId] = rest
  } else if (local) {
    next[channelId] = { ...current, local: true }
  } else {
    const { local: _drop, ...rest } = current
    if (Object.keys(rest).length === 0) delete next[channelId]
    else next[channelId] = rest
  }
  return next
}

/** 改一个频道的「允许执行」开关（`null` = 删掉覆盖，等于 false）。不改入参。 */
export function withChannelDsBotExecAllowed(
  config: ChannelDsBotConfig,
  channelId: string,
  allowed: boolean | null
): ChannelDsBotConfig {
  const next: Record<string, ChannelDsBotRoute> = { ...normalizeChannelDsBotConfig(config) }
  const current = next[channelId] ?? {}
  const { execAllowed: _drop, ...rest } = current
  const want = allowed === true
  if (!want) {
    if (Object.keys(rest).length === 0) delete next[channelId]
    else next[channelId] = rest
  } else {
    next[channelId] = { ...rest, execAllowed: true }
  }
  return next
}

/** 改一个频道指定的 bot（`null` = 删掉、回到默认主 Bot）。不改入参。 */
export function withChannelDsBotBot(
  config: ChannelDsBotConfig,
  channelId: string,
  botName: string | null
): ChannelDsBotConfig {
  const next: Record<string, ChannelDsBotRoute> = { ...normalizeChannelDsBotConfig(config) }
  const current = next[channelId] ?? {}
  const name = botName?.trim() ?? ''
  const { botName: _drop, ...rest } = current
  if (name.length === 0) {
    if (Object.keys(rest).length === 0) delete next[channelId]
    else next[channelId] = rest
  } else {
    next[channelId] = { ...rest, botName: name }
  }
  return next
}
