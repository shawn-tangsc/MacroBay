/** 产品旧路径转发壳（§4.1.10）：数据源设置 IPC 客户端在 `capabilities/data-sources/ui/read/intelligenceSourcesClient.ts`，经 `@capabilities/data-sources/ui` 转出；到期随旧路径清理批删除。 */
export {
  IntelligenceSourcesClientError,
  intelligenceSourcesClient,
  type IntelligenceSourcesClientErrorCode,
  type SourceEnableResult
} from '@capabilities/data-sources/ui'
