import { intelligenceSourcesClient } from '../../../shared/ipc/intelligenceSourcesClient'

/**
 * 产品侧把「手动重采这一格的源」接到通用数据源客户端。
 *
 * 能力包的 `collectCapitalConditionsSources` 不持有 IPC 客户端，只按目录表逐个调宿主传进来的
 * `runSourceNow`；页面本身（`pages/intelligence/index.tsx`）仍不直接碰任何 IPC 客户端。
 */
export async function runCapitalConditionsSourceNow(sourceId: string): Promise<void> {
  await intelligenceSourcesClient.runNow(sourceId)
}
