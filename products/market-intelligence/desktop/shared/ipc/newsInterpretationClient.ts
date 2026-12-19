/** 产品旧路径转发壳（§4.1.10）：新闻解读 IPC 客户端在 `capabilities/intelligence/ui/read/newsInterpretationClient.ts`，经 `@capabilities/intelligence/ui` 转出；到期随旧路径清理批删除。 */
export {
  newsInterpretationClient,
  readInterpretationSummary,
  requestNewsInterpretation,
  type NewsInterpretationClient,
  type NewsInterpretationReadView,
  type NewsInterpretationRequestClientView as NewsInterpretationRequestView,
  type NewsInterpretationRequestViewFitsPort
} from '@capabilities/intelligence/ui'
