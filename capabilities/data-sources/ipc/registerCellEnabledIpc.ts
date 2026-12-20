import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { DATA_SOURCES_IPC_METHODS } from '../contracts/ipcMethods'
import type { CellEnabledStore } from '../application/cellEnabledStore'

/**
 * 「格级启用」的 IPC：两个操作、一个共享实例。
 *
 * 存储只在主进程：渲染层拿不到路径、也不许自己拼文件。读失败**原样 reject**，
 * 不在 IPC 层吞掉——调用方按「启用」处理是它的显式决定，不是这里替它决定。
 * 产品 id 由装配方注入，能力层不写具体产品名。
 */
export function registerCellEnabledIpc(productId: string, register: ProductIpcRegistrar, store: CellEnabledStore): void {
  register(productId, DATA_SOURCES_IPC_METHODS.readCellEnabled, async () => store.readCellEnabled())
  register(productId, DATA_SOURCES_IPC_METHODS.setCellEnabled, async (payload) => {
    const parsed = parseCellEnabledWrite(payload)
    await store.setCellEnabled(parsed.cellId, parsed.enabled)
  })
  register(productId, DATA_SOURCES_IPC_METHODS.readCellSelection, async () => store.readCellSelection())
  register(productId, DATA_SOURCES_IPC_METHODS.setCellSelection, async (payload) => {
    const parsed = parseCellSelectionWrite(payload)
    await store.setCellSelection(parsed.cellId, parsed.sourceId)
  })
}

/** 写入参数：`cellId` 必须是非空字符串、`enabled` 必须是布尔；坏参数直接抛，不猜。 */
export function parseCellEnabledWrite(payload: unknown): { cellId: string; enabled: boolean } {
  const record = (payload ?? {}) as { cellId?: unknown; enabled?: unknown }
  if (typeof record.cellId !== 'string' || record.cellId.length === 0) {
    throw new Error('cell-enabled: cellId must be a non-empty string')
  }
  if (typeof record.enabled !== 'boolean') {
    throw new Error('cell-enabled: enabled must be a boolean')
  }
  return { cellId: record.cellId, enabled: record.enabled }
}

/** 选择参数：`cellId` 非空字符串；`sourceId` 是 null 或非空字符串，别的一律抛。 */
export function parseCellSelectionWrite(payload: unknown): { cellId: string; sourceId: string | null } {
  const record = (payload ?? {}) as { cellId?: unknown; sourceId?: unknown }
  if (typeof record.cellId !== 'string' || record.cellId.length === 0) {
    throw new Error('cell-enabled: cellId must be a non-empty string')
  }
  if (record.sourceId === null) return { cellId: record.cellId, sourceId: null }
  if (typeof record.sourceId !== 'string' || record.sourceId.length === 0) {
    throw new Error('cell-enabled: sourceId must be a non-empty string or null')
  }
  return { cellId: record.cellId, sourceId: record.sourceId }
}
