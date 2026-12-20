import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import {
  registerCockpitExtrasQueryIpc as registerCapabilityCockpitExtrasQueryIpc,
  registerCockpitQueryIpc as registerCapabilityCockpitQueryIpc
} from '@capabilities/derivatives'

/**
 * 产品旧路径薄包装（B1）：驾驶舱读数 IPC handler 已迁入
 * `capabilities/derivatives/ipc/cockpitQueryIpc.ts`；这里只绑定本产品 id 并保持原函数签名，
 * 到期随旧路径清理批删除。
 */
const PRODUCT_ID = 'market-intelligence'

export function registerCockpitExtrasQueryIpc(
  register: ProductIpcRegistrar,
  extras: () => ((input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>) | undefined
): void {
  registerCapabilityCockpitExtrasQueryIpc(PRODUCT_ID, register, extras)
}

export function registerCockpitQueryIpc(
  register: ProductIpcRegistrar,
  readings: () => ((input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>) | undefined,
  onFailure?: (failure: Readonly<{ reasonCode: 'handler-error' | 'unavailable'; endpoint: 'cockpit' }>) => void
): void {
  registerCapabilityCockpitQueryIpc(PRODUCT_ID, register, readings, onFailure)
}
