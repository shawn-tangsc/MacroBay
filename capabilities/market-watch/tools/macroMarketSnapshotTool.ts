import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'

/**
 * 市场状态块的美元、黄金与离岸人民币行，作为只读能力工具（§4.1.4.1）。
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
    lastRunAtMs: { type: 'integer' },
    lastPlan: { type: 'string' },
    readings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['seriesId', 'level', 'atMs', 'returns'],
        properties: {
          seriesId: {
            type: 'string',
            enum: ['dxy-real', 'dxy-synthetic', 'xau-usd', 'usd-cnh', 'usdt-usd'],
            description: '美元指数（dxy-real 真实 / dxy-synthetic 合成）、黄金（xau-usd）、离岸人民币（usd-cnh）；usdt-usd 是稳定币锚定读数，不属于上述三品种'
          },
          level: { type: 'number' },
          atMs: { type: 'integer' },
          returns: {
            type: 'object',
            additionalProperties: false,
            properties: {
              '15m': { type: 'number' },
              '1h': { type: 'number' },
              '4h': { type: 'number' },
              '24h': { type: 'number' },
              '7d': { type: 'number' }
            },
            description: '窗口百分比变化；该序列答不了的窗口缺席，不写 0'
          },
          synthetic: { type: 'boolean', description: '美元为合成指数' },
          live: {
            type: 'object',
            required: ['state', 'price', 'atMs'],
            properties: {
              state: { type: 'string', enum: ['disabled', 'connecting', 'live', 'stale', 'unavailable'] },
              price: { type: 'string' },
              atMs: { type: 'integer' }
            },
            description: '黄金未收盘实时 tick，不参与任何窗口收益'
          },
          sourceFailure: { type: 'string', enum: ['symbol-not-supported'], description: '供应商永久拒绝该品种，重试不会更新' }
        }
      }
    },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

export const macroMarketSnapshotTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取市场状态块的美元、黄金与离岸人民币快照：每条读数给该序列最新水平（level）与 15m/1h/4h/24h/7d 窗口变化（returns，百分比；缺失的窗口表示该序列无法回答该窗口，不代表 0）。美元指数来自 RealMarketAPI 的 ICE 美元指数（dxy-real，5 分钟，与面板同一份存储）；只有该源没有数据点、或本产品用 ICE 篮子合成的 dxy-synthetic 确实比它更新时才回退到合成值（reading 带 synthetic 标记，结果带 synthetic-dollar-index caveat），合成值不得当作官方 ICE 指数引用；真实那条停在收盘（例如周末 FX 休市）时仍显示它，不换仪器。黄金（xau-usd）的 live 价是未收盘的实时 tick（约 90 秒新鲜度），不是已收盘 bar，也不参与任何窗口计算。离岸人民币（usd-cnh）是美元兑离岸人民币汇率。快照还可能带一条稳定币锚定（usdt-usd）读数，它不是上述三品种的替代。若某品种被供应商永久拒绝，读数带 sourceFailure（如 symbol-not-supported），那是该源不再提供、不是这次没读到。数据是「现在」的读数，没有历史 asOf 参数。只读，不触发分析。',
  title: { 'zh-CN': '美元、黄金与离岸人民币快照', 'en-US': 'Dollar, gold and offshore yuan snapshot' },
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
