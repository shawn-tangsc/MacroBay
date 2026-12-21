import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'

/**
 * 市场状态块的美元与黄金行，作为只读能力工具（§4.1.4.1）。
 *
 * 与面板读同一份 `createMacroMarketSnapshotQuery` 快照：读口由能力统一运行时
 * `configureMarketWatchRuntime` 晚绑定注入。数据是「现在」的读数，没有历史 asOf，也不触发分析。
 */
const macroSnapshotEmptyInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {}
} as const

const macroMarketSnapshotOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['available', 'empty', 'unavailable'] },
    asOf: { type: 'string', format: 'date-time' },
    readings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['seriesId', 'level', 'atMs', 'returns'],
        properties: {
          seriesId: { type: 'string' },
          level: { type: 'number' },
          atMs: { type: 'integer' },
          returns: { type: 'object' },
          synthetic: { type: 'boolean' },
          live: { type: 'object' }
        }
      }
    },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

export const macroMarketSnapshotTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取市场状态块的美元与黄金快照：美元指数最新水平与 15m/1h/4h/24h 窗口变化，以及黄金最新价。限制：美元正线来自 RealMarketAPI 的 ICE 美元指数（dxy-real，5 分钟，与面板同一份存储）；只有该源没有数据点、或本产品用 ICE 篮子合成的 dxy-synthetic 确实比它更新时才回退到合成值（reading 带 synthetic 标记，结果带 synthetic-dollar-index caveat），合成值不得当作官方 ICE 指数引用；真实那条停在收盘（例如周末 FX 休市）时仍显示它，不换仪器；黄金的 live 价是未收盘的实时 tick（约 90 秒新鲜度），不是已收盘 bar，也不参与任何窗口计算；窗口缺失表示该序列无法回答该窗口，不代表 0。数据是「现在」的读数，没有历史 asOf 参数。只读，不触发分析。',
  title: { 'zh-CN': '美元与黄金快照', 'en-US': 'Dollar and gold snapshot' },
  inputSchema: macroSnapshotEmptyInputSchema,
  outputSchema: macroMarketSnapshotOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-macro-market-snapshot'
})

let boundReader: (() => MacroMarketSnapshot | undefined) | undefined

/** 能力统一运行时的晚绑定读口：`configureMarketWatchRuntime` 建好宏观市场快照后绑定。 */
export function setMacroMarketSnapshotToolReader(
  reader: (() => MacroMarketSnapshot | undefined) | undefined
): void {
  boundReader = reader
}

export async function handleGetMacroMarketSnapshot(): Promise<unknown> {
  try {
    return boundReader?.() ?? { state: 'unavailable' }
  } catch {
    return { state: 'unavailable' }
  }
}
