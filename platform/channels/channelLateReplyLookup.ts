import { supportedChannelSql } from './ChannelManagementPredicates'

/**
 * 迟到回复要用到的两条只读查询。
 *
 * 为什么单独成文件：`ChannelInboundRepository` 是**只许变小**的基线文件（921 行），
 * 把新查询塞进去会把它顶穿；这两条又只服务「迟到回复」一件事，放在这里职责更清楚。
 */
type PreparedDatabase = {
  connection: {
    prepare: (sql: string) => {
      get: (param: string) => unknown
      all: (param: string) => unknown[]
    }
  }
}

const SUPPORTED_CHANNEL_C_SQL = (): string => supportedChannelSql('c')

/**
 * 按会话键哈希找回它属于哪条通道、哪个会话、哪个 agent。
 * 必须**恰好一条**且那条通道在用：多于一条按「找不到」处理——宁可少发，不许发错聊天。
 */
export function findChannelConversationByKeyHash(
  database: PreparedDatabase,
  conversationHash: string
): { channelId: string; conversationId: string; agentId: string } | null {
  const rows = database.connection.prepare(
    `select v.id as conversation_id, c.id as channel_id, c.agent_id
     from channel_conversations v
     join agent_channels c on c.id = v.channel_id
     where v.conversation_key_hash = ? and c.lifecycle_state = 'enabled' and c.requested_enabled = 1
       and c.agent_id is not null and ${SUPPORTED_CHANNEL_C_SQL()}`
  ).all(conversationHash) as Array<{ conversation_id: string; channel_id: string; agent_id: string }>
  if (rows.length !== 1) return null
  return { channelId: rows[0]!.channel_id, conversationId: rows[0]!.conversation_id, agentId: rows[0]!.agent_id }
}

/** 这个会话上还有没有未落定的入站派发：有的话迟到回复不许走（由那次派发自己的回复负责）。 */
export function hasActiveDispatchForConversation(database: PreparedDatabase, conversationId: string): boolean {
  const row = database.connection.prepare(
    `select 1 as present from channel_inbound_work_items
     where conversation_id = ? and status in ('processing', 'dispatching', 'unknown-after-restart') limit 1`
  ).get(conversationId) as { present?: number } | undefined
  return row?.present === 1
}
