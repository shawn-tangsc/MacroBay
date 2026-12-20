import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import type { CoreIndicatorSourcePrefs } from '../application/coreIndicatorSourcePrefsStore'
import { CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS } from '../contracts/coreIndicatorSourcePrefsIpc'

/**
 * 「指标 × 源」第二层配置的 IPC：两个操作、一个共享实例。
 *
 * 存储只在主进程；读失败**原样 reject**（调用方按「开」处理是它的显式决定，不是这里替它决定）。
 * 产品 id 与存储实例均由装配方注入，能力层不写具体产品名、不读应用路径。
 */
export function registerCoreIndicatorSourcePrefsIpc(
  productId: string,
  register: ProductIpcRegistrar,
  store: CoreIndicatorSourcePrefs
): void {
  register(productId, CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS.read, async () => store.readDisabled())
  register(productId, CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS.set, async (payload) => {
    const parsed = parseCoreIndicatorSourcePrefWrite(payload)
    await store.setSourceEnabled(parsed.preferenceKey, parsed.enabled)
  })
}

/** 写入参数：`preferenceKey` 必须是非空字符串、`enabled` 必须是布尔；坏参数直接抛，不猜。 */
export function parseCoreIndicatorSourcePrefWrite(payload: unknown): { preferenceKey: string; enabled: boolean } {
  const record = (payload ?? {}) as { preferenceKey?: unknown; enabled?: unknown }
  if (typeof record.preferenceKey !== 'string' || record.preferenceKey.length === 0) {
    throw new Error('core-indicator-sources: preferenceKey must be a non-empty string')
  }
  if (typeof record.enabled !== 'boolean') {
    throw new Error('core-indicator-sources: enabled must be a boolean')
  }
  return { preferenceKey: record.preferenceKey, enabled: record.enabled }
}
