import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { MANUAL_MACRO_IPC_METHODS } from '../contracts/manualMacroIpc'
import type { ManualMacroReads } from '../jobs/manualMacroRead'

/**
 * 宏观抽屉「叫辰龙解读 / 推送结论」三条手工 IPC 的统一路径自注册。
 *
 * 方法名以 `MANUAL_MACRO_IPC_METHODS` 为唯一来源；`manualMacroReads` 缺失时三个 handler 都
 * fail-closed 报 `manual-macro-reads-unconfigured`，不静默空答。
 */
export function registerManualMacroIpc(
  productId: string,
  register: ProductIpcRegistrar,
  manualMacroReads: ManualMacroReads | undefined
): void {
  const requireReads = (): ManualMacroReads => {
    if (manualMacroReads === undefined) throw new Error('manual-macro-reads-unconfigured')
    return manualMacroReads
  }
  register(productId, MANUAL_MACRO_IPC_METHODS.startManualMacroRead, async () => requireReads().start())
  register(productId, MANUAL_MACRO_IPC_METHODS.getManualMacroState, async () => requireReads().state())
  register(productId, MANUAL_MACRO_IPC_METHODS.pushManualMacroConclusion, async () => requireReads().push())
}
