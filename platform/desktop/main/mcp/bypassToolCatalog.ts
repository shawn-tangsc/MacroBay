/**
 * Owner: platform/desktop/main/mcp。
 *
 * 旁路里那份工具清单的**唯一装配点**：产品声明的只读工具 + 平台自己的只读能力（频道投递记录）。
 *
 * 为什么不各自往服务端塞：`createBypassMcpProvider` 只认一份 `resolveTools`，两处各塞一份就会
 * 出现「谁后调谁盖掉前面」或者「顺序每次不同、模型侧 KV 前缀抖动」。这里合成并**按名字排序**。
 */
import type { McpServerTool } from '../../../mcp/server'
import { resolveChannelDeliveryRecordTools } from './channelDeliveryRecordTools'
import { resolveProductMcpTools, type ProductMcpToolOptions } from './productMcpTools'

export function resolveBypassTools(options: ProductMcpToolOptions = {}): McpServerTool[] {
  return [...resolveProductMcpTools(options), ...resolveChannelDeliveryRecordTools()]
    .sort((left, right) => left.name.localeCompare(right.name))
}
