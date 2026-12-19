/**
 * 产品旧路径转发壳（A4 `market-watch`）：读 client 已迁入
 * `capabilities/market-watch/ui/read/dashboardFeedStatusClient.ts`；到期随旧路径清理批删除。
 */
export {
  createDashboardFeedStatusClient,
  type DashboardFeedStatusClient
} from '@capabilities/market-watch/ui'
