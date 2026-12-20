/**
 * 丑牛事业部成员名单读 client 的兼容转出（2026-12-20）。
 *
 * 实现按 we-media 域迁入 `capabilities/we-media/ui/read/oxDivisionClient.ts`；
 * 本文件只保留转出，供本包 `ui/index.ts` 的既有导出路径继续使用；到期随旧路径清理批删除。
 */
export {
  createOxDivisionClient,
  type OxDivisionClient
} from '@capabilities/we-media/ui'
