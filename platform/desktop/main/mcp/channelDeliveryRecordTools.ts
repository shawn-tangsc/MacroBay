/**
 * Owner: platform/desktop/main/mcp。
 *
 * 频道**投递记录**的只读能力（2026-12-10）：祖师爷在手机上被问「刚才那条发出去没有」时，
 * 唯一能回答的来源是这张记录表。这里只把它**读出来**，不写、不重发、不返回正文。
 *
 * 三态答话面（文案口径由产品定，这里只保证数据能分辨）：
 * ```
 * unknown-after-send / pending / sending  → 交出去了但没拿到回执（不知道到没到）
 * skipped                                  → 没发（带 skipReason）
 * failed                                   → 失败（带 errorCode）
 * delivered                                → 已投递
 * 查不到行（空数组）                        → 「没有这条记录」
 * 接口没接（本模块 source 为 null）          → isError：读不到投递记录
 * ```
 * 后两句必须是两句不同的话：**「没有」与「读不到」永远不许合并**。
 */

import type { McpServerTool, McpToolCallResult } from '../../../mcp/server'
import type { ChannelDeliveryRecord } from '../../../ai/agent-platform/channels/channelDeliveryRecordLookup'
import { CHANNEL_DELIVERY_RECORD_LIMIT } from '../../../ai/agent-platform/channels/channelDeliveryRecordLookup'

export type ChannelDeliveryRecordQuery = (input: {
  channelId?: string
  sourceId?: string
  limit?: number
}) => readonly ChannelDeliveryRecord[]

let query: ChannelDeliveryRecordQuery | null = null

/** 组合根注入读库能力；传 null 清除（测试或频道模块卸载后）。 */
export function setChannelDeliveryRecordQuery(next: ChannelDeliveryRecordQuery | null): void {
  query = next
}

export const CHANNEL_DELIVERY_RECORD_TOOL_NAME = 'channel_delivery_record'

/** 有 sourceId 就是「按这一单反查」，否则是「最近几条」——两种查法同一个工具，参数不同。 */
export function resolveChannelDeliveryRecordTools(): McpServerTool[] {
  return [
    {
      name: CHANNEL_DELIVERY_RECORD_TOOL_NAME,
      description:
        '查频道的投递记录（只读）：给 sourceId 就查那一单，不给就查最近几条。'
        + `返回 status / attemptCount / sendRevision / sourceType / sourceId / completedAt，最多 ${CHANNEL_DELIVERY_RECORD_LIMIT.max} 条。`
        + 'status 为 pending / sending / unknown-after-send 时表示「交出去了但没拿到回执，不知道到没到」：'
        + '既不要说成已发送，也不要说成失败。返回空数组表示没有这条记录。',
      inputSchema: {
        type: 'object',
        properties: {
          channelId: { type: 'string', description: '只查这条通道的记录；不传就是全部通道。' },
          sourceId: { type: 'string', description: '按这一单的身份反查（例如那次派发的 dispatchId）。' },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: CHANNEL_DELIVERY_RECORD_LIMIT.max,
            description: `返回条数，默认 ${CHANNEL_DELIVERY_RECORD_LIMIT.default}。`
          }
        },
        additionalProperties: false
      },
      call: async (input: unknown): Promise<McpToolCallResult> => {
        const source = query
        if (source === null) {
          // 读不到 ≠ 没有：必须是一句不同的话，且不许折成空数组。
          return {
            isError: true,
            content: [{ type: 'text', text: '投递记录的查询接口没有接上，现在读不到。' }],
            structuredContent: { errorCode: 'channel-delivery-record-unavailable' }
          }
        }
        const params = (input ?? {}) as { channelId?: unknown; sourceId?: unknown; limit?: unknown }
        const records = source({
          ...(typeof params.channelId === 'string' && params.channelId !== '' ? { channelId: params.channelId } : {}),
          ...(typeof params.sourceId === 'string' && params.sourceId !== '' ? { sourceId: params.sourceId } : {}),
          limit: typeof params.limit === 'number' ? params.limit : undefined
        })
        const payload = {
          state: records.length === 0 ? ('not-found' as const) : ('found' as const),
          records
        }
        return {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          structuredContent: { ...payload }
        }
      }
    }
  ]
}
