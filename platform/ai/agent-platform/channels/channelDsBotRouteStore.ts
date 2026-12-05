import {
  normalizeChannelDsBotConfig,
  withChannelDsBotBot,
  withChannelDsBotExecAllowed,
  withChannelDsBotLocal,
  type ChannelDsBotConfig
} from './channelDsBotBinding'

/**
 * 频道 → 旁路 bot 的配置**落盘**（用户 2026-12-04 的「映射放我们自己的存储」）。
 *
 * 只存一份 JSON：`{ "channels": { "<channelId>": { "local": true, "botName": "寅虎" } } }`。
 * 不写进 `state.json`——那份是 agent 状态快照，换一次快照就会把用户的选择冲掉。
 *
 * 读的时候**一律过归一化**：坏条目（空 id、非对象、`local: "yes"` 这种）直接丢掉，
 * 而不是让一个字符串 `local` 一路走到「关掉了却还在接桥」。
 */
export type ChannelDsBotRouteStore = {
  read: () => Promise<ChannelDsBotConfig>
  setLocal: (channelId: string, local: boolean | null) => Promise<ChannelDsBotConfig>
  setBot: (channelId: string, botName: string | null) => Promise<ChannelDsBotConfig>
  setExecAllowed: (channelId: string, allowed: boolean | null) => Promise<ChannelDsBotConfig>
}

type JsonLikeStorage = {
  read: () => Promise<unknown>
  write: (value: unknown) => Promise<void>
}

export function createChannelDsBotRouteStore(storage: JsonLikeStorage): ChannelDsBotRouteStore {
  const read = async (): Promise<ChannelDsBotConfig> => {
    const raw = await storage.read()
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return normalizeChannelDsBotConfig((raw as { channels?: unknown }).channels)
  }

  const write = async (next: ChannelDsBotConfig): Promise<ChannelDsBotConfig> => {
    // 只写归一化之后的表：落盘的与读出来的是同一份，下一次读不会因为脏条目而变化。
    await storage.write({ channels: next })
    return next
  }

  return {
    read,
    async setLocal(channelId, local) {
      return write(withChannelDsBotLocal(await read(), channelId, local))
    },
    async setBot(channelId, botName) {
      return write(withChannelDsBotBot(await read(), channelId, botName))
    },
    async setExecAllowed(channelId, allowed) {
      return write(withChannelDsBotExecAllowed(await read(), channelId, allowed))
    }
  }
}
