import type { AgentChannelEntity, CreateAgentChannelDto, AgentChannelListQuery, UpdateAgentChannelDto } from '../schemas/channelSchemas'
import type { AgentPlatformQueryAdapters, AgentPlatformStateStore } from './agentServiceTypes'

export class AgentChannelService {
  constructor(
    private readonly store: AgentPlatformStateStore,
    private readonly queries: AgentPlatformQueryAdapters = {}
  ) {}

  async create(data: CreateAgentChannelDto | AgentChannelEntity): Promise<AgentChannelEntity> {
    void data
    throw new Error('channel-legacy-write-rejected')
  }

  async get(id: string): Promise<AgentChannelEntity | null> {
    return (await this.store.getState()).channels.find((channel) => channel.id === id) ?? null
  }

  async getRequired(id: string): Promise<AgentChannelEntity> {
    const channel = await this.get(id)
    if (!channel) throw new Error(`Channel "${id}" was not found.`)
    return channel
  }

  async findBySessionId(sessionId: string): Promise<AgentChannelEntity | null> {
    const channel = this.queries.channels?.findBySessionId(sessionId)
    if (channel) return channel
    return (await this.store.getState()).channels.find((channel) => channel.sessionId === sessionId) ?? null
  }

  async list(query: AgentChannelListQuery = {}): Promise<AgentChannelEntity[]> {
    const channels = this.queries.channels?.list(query)
    if (channels) return channels
    return (await this.store.getState()).channels.filter((channel) => {
      if (query.agentId && channel.agentId !== query.agentId) return false
      if (query.type && channel.type !== query.type) return false
      return true
    })
  }

  async update(id: string, patch: UpdateAgentChannelDto): Promise<AgentChannelEntity | null> {
    void id
    void patch
    throw new Error('channel-legacy-write-rejected')
  }

  async delete(id: string): Promise<boolean> {
    const snapshot = await this.store.getState()
    if (!snapshot.channels.some((channel) => channel.id === id)) return false
    if (this.store.transactChannelDeletionMutation) {
      await this.store.transactChannelDeletionMutation({
        channelId: id,
        mutate: (state) => ({ state, result: true, audits: [] })
      })
      return true
    }
    await this.store.update((state) => ({
      ...state,
      channels: state.channels.filter((channel) => channel.id !== id)
    }))
    this.queries.channels?.delete?.(id)
    return true
  }

  async addActiveChatId(channelId: string, chatId: string): Promise<void> {
    void channelId
    void chatId
    throw new Error('channel-legacy-write-rejected')
  }
}
