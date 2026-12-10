import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { OX_DIVISION_IPC_METHODS, OX_DIVISION_PRODUCT_ID, type OxDivisionMembersIpcResult }
  from '../../../contracts/oxDivisionIpc'
import type { OxDivisionMemberStore } from '../macro-calendar/oxDivisionMemberStore'

/**
 * 「丑牛事业部」的读口（用户 2026-12-10）。
 *
 * **只读**：依赖类型就是 `Pick<OxDivisionMemberStore, 'list'>`——写入口（ensureTask / claimDue /
 * settle / archiveStale）根本不在手里，渲染层要改状态也改不了（判据③：暴露写能力即红）。
 *
 * **归档的照样返回**：IPC 层不过滤，折叠区由渲染层分（判据①：在 IPC 层过滤掉即红）。
 * 读失败回 `unavailable`，不回空数组——「拿不到」与「确实没有」是两件事（判据②）。
 */
export function registerOxDivisionIpc(
  register: ProductIpcRegistrar,
  members: Pick<OxDivisionMemberStore, 'list'>
): void {
  register(OX_DIVISION_PRODUCT_ID, OX_DIVISION_IPC_METHODS.members, async (): Promise<OxDivisionMembersIpcResult> => {
    try {
      return Object.freeze({ state: 'available', members: await members.list() })
    } catch {
      return Object.freeze({ state: 'unavailable', reasonCode: 'ox-division-members-unreadable' })
    }
  })
}
