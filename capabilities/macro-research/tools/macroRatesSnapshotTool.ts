import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import { macroResearchReadPorts } from '../public-query/macroResearchReadPorts'

/**
 * FRED 日频利率块，作为只读能力工具（§4.1.4.1）。
 *
 * 读的是面板同一份 `createMacroRatesSnapshotQuery` 快照；读口由产品装配晚绑定注入。
 * 日频收盘可能滞后数个交易日，结果必须带 `official-daily-close` caveat。
 */
const macroSnapshotEmptyInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {}
} as const

const macroRatesSnapshotOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['available', 'empty', 'unavailable'] },
    asOf: { type: 'string', format: 'date-time' },
    readings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['seriesId', 'metricKey', 'actual', 'period'],
        properties: {
          seriesId: { type: 'string' },
          metricKey: { type: 'string' },
          actual: { type: 'number' },
          previous: { type: 'number' },
          period: { type: 'string' }
        }
      }
    },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

export const macroRatesSnapshotTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取 FRED 的四条日频利率序列：10Y 名义收益率(DGS10)、10Y 实际利率(DFII10)、2Y 收益率(DGS2)、10Y 盈亏平衡通胀(T10YIE)，每条带观察日 period(YYYY-MM-DD)与可用时的上一交易日 previous。限制：这是官方**日频收盘**，每个交易日一个观测，可能滞后数个交易日，周末与美国休市日没有新值；它不能解释盘中波动，结果带 official-daily-close caveat；previous 缺失表示没有上一交易日读数，不是 0；没有读数的序列直接缺席（该行显示未接入），不会以 0 或上一日值填充。数据是「现在」的读数，没有历史 asOf 参数。只读，不触发分析。',
  title: { 'zh-CN': '美债日频利率', 'en-US': 'Daily rates snapshot' },
  inputSchema: macroSnapshotEmptyInputSchema,
  outputSchema: macroRatesSnapshotOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-macro-rates-snapshot'
})

let boundReader: (() => MacroRatesSnapshot | undefined) | undefined

/** 产品装配处的晚绑定读口：快照查询在模块组装之后才接上。 */
export function setMacroRatesSnapshotToolReader(
  reader: (() => MacroRatesSnapshot | undefined) | undefined
): void {
  boundReader = reader
}

export async function handleGetMacroRatesSnapshot(): Promise<MacroRatesSnapshot> {
  try {
    return boundReader === undefined
      ? macroResearchReadPorts.queryMacroRatesSnapshot() ?? { state: 'unavailable' }
      : boundReader() ?? { state: 'unavailable' }
  } catch {
    return { state: 'unavailable' }
  }
}
