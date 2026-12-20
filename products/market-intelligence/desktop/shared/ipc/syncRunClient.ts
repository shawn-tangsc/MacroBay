/** 产品旧路径转发壳（§4.1.10）：运行日志读口在 `capabilities/data-sources/ui/read/syncRunClient.ts`，经 `@capabilities/data-sources/ui` 转出；到期随旧路径清理批删除。 */
export { sanitize, sanitizeAggregates, syncRunClient } from '@capabilities/data-sources/ui'
