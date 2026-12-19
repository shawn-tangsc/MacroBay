/** 产品旧路径转发壳（§4.1.10）：新闻情绪 IPC 客户端在 `capabilities/intelligence/ui/read/newsSentimentClient.ts`，经 `@capabilities/intelligence/ui` 转出；到期随旧路径清理批删除。 */
export {
  NewsSentimentClientError,
  createNewsSentimentClient,
  newsSentimentClient,
  type NewsSentimentClient,
  type NewsSentimentUnavailableView
} from '@capabilities/intelligence/ui'
