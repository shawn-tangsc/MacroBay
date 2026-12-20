import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import { DATA_SOURCES_IPC_METHODS } from '../../contracts/ipcMethods'
import type { CellEnabledClient } from '../../contracts/cellEnabled'

/**
 * 渲染层看到的「格级启用」：只有读与写两个动作。
 *
 * `read()` 只回显式写过的格子（缺键由调用方当作启用）；`write()` 只动那一个格子。
 * 读失败**不会被吞**：调用方要按「启用」处理，是它自己显式 catch 的选择。
 */
export const cellEnabledClient: CellEnabledClient = {
  async read() {
    return await invokeRegisteredMethod(DATA_SOURCES_IPC_METHODS.readCellEnabled) as Record<string, boolean>
  },
  async write(cellId, enabled) {
    await invokeRegisteredMethod(DATA_SOURCES_IPC_METHODS.setCellEnabled, { cellId, enabled })
  },
  async readSelection() {
    return await invokeRegisteredMethod(DATA_SOURCES_IPC_METHODS.readCellSelection) as Record<string, string>
  },
  async writeSelection(cellId, sourceId) {
    await invokeRegisteredMethod(DATA_SOURCES_IPC_METHODS.setCellSelection, { cellId, sourceId })
  }
}
