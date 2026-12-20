import type { ProductIpcHandler } from '@platform/desktop/ipc/productIpcRegistry'

import type { OxDivisionMembersIpcResult } from '../contracts/oxDivisionIpc'
import type { OxDivisionMemberStore } from '../macro-calendar/oxDivisionMemberStore'

/**
 * 「丑牛事业部」的读口 handler（用户 2026-12-10；2026-12-20 从产品 `registerOxDivisionIpc` 迁入）。
 *
 * **只读**：依赖类型就是 `Pick<OxDivisionMemberStore, 'list'>`——写入口（ensureTask / claimDue /
 * settle / archiveStale）根本不在手里，渲染层要改状态也改不了（判据③：暴露写能力即红）。
 *
 * **归档的照样返回**：IPC 层不过滤，折叠区由渲染层分（判据①：在 IPC 层过滤掉即红）。
 * 读失败回 `unavailable`，不回空数组——「拿不到」与「确实没有」是两件事（判据②）。
 *
 * 产品只保留 productId 与方法名的注册壳（`registerOxDivisionIpc`）。
 */
export function createOxDivisionIpcHandler(
  members: Pick<OxDivisionMemberStore, 'list'>
): ProductIpcHandler {
  return async (): Promise<OxDivisionMembersIpcResult> => {
    try {
      return Object.freeze({ state: 'available', members: await members.list() })
    } catch {
      return Object.freeze({ state: 'unavailable', reasonCode: 'ox-division-members-unreadable' })
    }
  }
}
