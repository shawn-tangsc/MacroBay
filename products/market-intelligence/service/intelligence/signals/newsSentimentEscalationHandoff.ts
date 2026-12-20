/** 产品旧路径转发壳（§4.1.6）：新闻升级信号入队后标记已处理的能力实现已迁 `capabilities/intelligence/news-sentiment/newsSentimentEscalationHandoff.ts`，经 `@capabilities/intelligence` 转出；到期随旧路径清理批删除。 */
export {
  markEscalationsHandled,
  newsSentimentEscalationHandoff
} from '@capabilities/intelligence'
