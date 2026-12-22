import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import {
  macroMarketSnapshotPublicPolicy,
  parseMacroMarketSnapshot,
  type MacroMarketSnapshotQuery,
  type MacroMarketSnapshotView
} from '../../contracts/macroMarketSnapshotContracts'

/** 请求最多带一个「美元格选了哪个源」；答案到达时再校验一次，永远不信任。 */
export function createMacroMarketSnapshotClient() {
  return {
    async query(input: MacroMarketSnapshotQuery = {}): Promise<MacroMarketSnapshotView> {
      try {
        const result = await invokeRegisteredMethod(macroMarketSnapshotPublicPolicy.method, input)
        return parseMacroMarketSnapshot(result) ?? unavailable()
      } catch { return unavailable() }
    }
  }
}

function unavailable(): MacroMarketSnapshotView {
  return Object.freeze({ state: 'unavailable' as const })
}

export type MacroMarketSnapshotClient = ReturnType<typeof createMacroMarketSnapshotClient>
