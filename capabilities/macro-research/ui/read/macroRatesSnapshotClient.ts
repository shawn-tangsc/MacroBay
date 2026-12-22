import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import {
  macroRatesSnapshotPublicPolicy,
  parseMacroRatesSnapshot,
  type MacroRatesSnapshotView
} from '../../contracts/macroRatesSnapshotContracts'

/**
 * The renderer's read of the dashboard's daily FRED rate rows. The request carries no arguments; the
 * answer is re-validated on arrival with the same parser the main process ran, so a malformed payload
 * reads as 未接入 rather than as a figure.
 *
 * 默认经平台 `invokeRegisteredMethod`（method→product 路由由生成表给出，包内不写产品 id）；
 * 可选注入只是为了用例替换调用面。
 */
export function createMacroRatesSnapshotClient(
  invoke: (method: string, payload?: unknown) => Promise<unknown> = invokeRegisteredMethod
) {
  return {
    async query(): Promise<MacroRatesSnapshotView> {
      try {
        const result = await invoke(macroRatesSnapshotPublicPolicy.method, {})
        return parseMacroRatesSnapshot(result) ?? unavailable()
      } catch { return unavailable() }
    }
  }
}

function unavailable(): MacroRatesSnapshotView {
  return Object.freeze({ state: 'unavailable' as const })
}

export type MacroRatesSnapshotClient = ReturnType<typeof createMacroRatesSnapshotClient>
