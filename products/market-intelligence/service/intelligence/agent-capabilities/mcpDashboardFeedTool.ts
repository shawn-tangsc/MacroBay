import type { McpServerTool } from '@platform/mcp/server'

import type { DashboardFeedStatusQuery } from '../macro-market/dashboardFeedStatusQuery'

/**
 * 样板工具：`get_dashboard_feed_status`（来源状态 / 缺口）。
 *
 * 这是 chief 现在最缺的一件事——它要能问「现在哪些数据源拿不到、为什么」。
 * 输出就是看板「来源状态」那条用的同一份读数（`DashboardFeedStatusQuery.status()`），
 * 一行一个源：开关、凭据在不在、上次成功时刻、最近一次终止性失败码。
 *
 * 状态口径（四类都靠这些字段表达，不新增别的说法）：
 * - 源关着          `enabled: false`
 * - 没配凭据        `hasCredential: false`（并且 `failureCode` 可能是 `credential-missing`）
 * - 拿不到          `failureCode` 有值（`query-failed` 一类，来自那份冻结的失败码表）
 * - 曾经成功        有 `lastSuccessAtMs`；没有这个字段 = 这台机器上还没成功过，**不是成功**
 *
 * 只读、无入参（时间窗口由看板自己决定，这一层不重算）。
 */
export function createDashboardFeedStatusMcpTool(query: Pick<DashboardFeedStatusQuery, 'status'>): McpServerTool {
  return {
    name: 'get_dashboard_feed_status',
    description:
      '每个数据源现在能不能读到：是否启用、是否已配凭据、上次成功时刻、最近一次终止性失败码。'
      + '没有 lastSuccessAtMs 表示这台机器上还没成功过（不是成功）；failureCode 有值表示拿不到。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    call: async () => {
      const feeds = await query.status()
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({ state: feeds.length > 0 ? 'available' : 'empty', feeds })
        }],
        structuredContent: { state: feeds.length > 0 ? 'available' : 'empty', feeds }
      }
    }
  }
}
