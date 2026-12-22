import { weMediaRoleRows } from './roles'

/**
 * 写手显示名（列表/详情/殿抽屉共用一份）：`publish-writer-*` → 角色表 `zh`（如「墨鳞」）。
 * 空或映射不到返回 undefined（不把内部 id 透到屏上；界面按「没有记录写手」处理）。
 */
export function writerDisplayName(writer: unknown): string | undefined {
  if (typeof writer !== 'string' || writer === '') return undefined
  return weMediaRoleRows.find((row) => row.agentId === writer)?.zh
}
