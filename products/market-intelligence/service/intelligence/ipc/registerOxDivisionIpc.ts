import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { createOxDivisionIpcHandler, type OxDivisionMemberStore } from '@capabilities/event-watch'

import { OX_DIVISION_IPC_METHODS } from '@capabilities/event-watch/browser'

const OX_DIVISION_PRODUCT_ID = 'market-intelligence' as const

/**
 * 「丑牛事业部」只读 IPC 的产品注册接线（用户 2026-12-10；2026-12-20 handler 归能力包）。
 *
 * handler 本体在 `capabilities/event-watch/ipc/oxDivisionIpc.ts`；产品只保留 productId 与方法名
 * 的绑定（产品装配自己的事），以及只读依赖形状 `Pick<OxDivisionMemberStore, 'list'>`。
 */
export function registerOxDivisionIpc(
  register: ProductIpcRegistrar,
  members: Pick<OxDivisionMemberStore, 'list'>
): void {
  register(OX_DIVISION_PRODUCT_ID, OX_DIVISION_IPC_METHODS.members, createOxDivisionIpcHandler(members))
}
