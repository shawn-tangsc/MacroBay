/**
 * 产品旧路径转发壳（B1）：发帖记录只读 client 已迁入
 * `capabilities/we-media/ui/read/postRunSourceClient.ts`；到期随旧路径清理批删除。
 */
export {
  createPostRunSourceClient,
  type PostRunSourceClient
} from '@capabilities/we-media/ui'
