import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import { macroResearchReadPorts } from '../public-query/macroResearchReadPorts'
import { macroRatesAnalysisViewOf, type MacroRatesAnalysisView } from './macroRatesAnalysisView'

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
    rows: {
      type: 'array',
      items: {
        type: 'object',
        required: ['rowId', 'kind', 'unit', 'actual', 'change1d', 'period', 'history'],
        properties: {
          rowId: { type: 'string', enum: ['3m', '2y', '5y', '10y', '30y', '10y2y', '10y3m', 'real', 'breakeven'] },
          kind: { type: 'string', enum: ['yield', 'spread', 'decomposition'] },
          unit: { type: 'string', enum: ['percent', 'bp'] },
          seriesId: { type: 'string' },
          metricKey: { type: 'string' },
          key: { type: 'string' },
          actual: { type: 'number' },
          previous: { type: 'number' },
          change1d: { type: ['number', 'null'] },
          period: { type: 'string' },
          history: { type: 'object' }
        }
      }
    },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

export const macroRatesSnapshotTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取美债关键期限的紧凑分析视图（不返回 260 点原始窗口）：3M/2Y/5Y/10Y/30Y 名义收益率、10Y 实际利率、10Y 盈亏平衡通胀、10Y−2Y 与 10Y−3M 价差；每行给现值 actual、上一交易日 previous（可用时）、1 日变动 change1d（bp，与面板同口径，缺上一交易日或窗口不足时 null，不补 0）、观测日 period(YYYY-MM-DD)，以及 1 年历史参照 history：最近约 252 个交易日的区间 min/max、当前值一年分位 currentPercentile、单日变动一年分位 change1d.percentile（均为 0–100 一位小数，经验分布口径）。历史样本少于 60 个交易日时 history 为 state=unavailable、reason=history-sample-insufficient 并带 sampleSize/requiredSampleSize，不出区间与分位。限制：这是官方**日频收盘**，每个交易日一个观测，可能滞后数个交易日，周末与美国休市日没有新值；它不能解释盘中波动，结果带 official-daily-close caveat；没有读数的行直接缺席，不会以 0 或上一日值填充。数据是「现在」的读数（asOf 为本次读取时刻，各行的 period 是观测日），没有历史 asOf 参数。只读，不触发分析。',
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

export async function handleGetMacroRatesSnapshot(): Promise<MacroRatesAnalysisView> {
  try {
    const snapshot = boundReader === undefined
      ? macroResearchReadPorts.queryMacroRatesSnapshot() ?? { state: 'unavailable' }
      : boundReader() ?? { state: 'unavailable' }
    return macroRatesAnalysisViewOf(snapshot as MacroRatesSnapshot)
  } catch {
    return { state: 'unavailable' }
  }
}
