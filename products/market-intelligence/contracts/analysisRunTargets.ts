import type { ModuleSignalModuleId } from './moduleSignal'

/**
 * 「立即分析」下拉里能**空跑**的那几档（用户 2026-12-07 09:5x：点立即分析要能选跑哪一档）。
 *
 * 只有「不绑任何东西也能跑出一份判断」的档位能进这张表：
 * - 子鼠（市场状态）、寅虎（恐惧贪婪）、未羊（资金面）、戌狗（永续持仓）按当前快照就能跑；
 * - 酉鸡（定时盘口）是**默认档**：不带模块，与「立即分析」原来的行为逐字一致（向后兼容）。
 *
 * 故意不在表里的两档（不是漏了）：
 * - **辰龙（宏观发布）**必须绑一场具体发布（eventKey + scheduledAt），空跑没有意义；将来要放，
 *   形态是「先选一场发布再跑」；
 * - **申猴（重点舆情）**按新闻条目触发，不是空跑一档。
 * 一条守卫断言这两枚不许出现在下拉里（`analysisRunTargets.test.ts`）。
 */
export const ANALYSIS_RUN_TARGET_KEYS = Object.freeze([
  // **没有默认项**（用户 2026-12-07 11:2x：「无论如何都要用户选的，不是默认鸡」）：
  // 打开菜单不预选、不跑任何一档，点哪一项才跑哪一档。
  'market-state',
  'fear-greed',
  'capital',
  'open-interest',
  'scheduledOpen'
] as const)

export type AnalysisRunTargetKey = (typeof ANALYSIS_RUN_TARGET_KEYS)[number]

/**
 * 选了哪一档 → 运行行上的 `moduleId`。
 *
 * 酉鸡（定时盘口）**不带模块**：那正是今天「立即分析」的形状（`manual.refresh` + 无模块 → 酉鸡），
 * 默认项因此不是新行为，是原行为。
 */
export function analysisRunTargetModuleId(target: AnalysisRunTargetKey): AnalysisManualModuleId | undefined {
  // 四档模块 id 都在手动白名单里（酉鸡不带模块），转换因此是恒等的，不抛、不回落。
  return target === 'scheduledOpen' ? undefined : target
}

/**
 * 手动入口（`manual.refresh`）**允许带的模块 id**——IPC 的白名单。
 *
 * 五档里能带模块的四档，加宏观页「叫辰龙解读」的 `ust-rates`（Chief 2026-12-07 已定的入口）。
 * 别的值一律当非法请求：不猜、也不回落成「无模块」——回落就会署酉鸡的名，比拒绝更坏。
 */
export const ANALYSIS_MANUAL_MODULE_IDS = Object.freeze([
  'market-state',
  'fear-greed',
  'capital',
  'open-interest',
  'ust-rates'
] as const)

export type AnalysisManualModuleId = (typeof ANALYSIS_MANUAL_MODULE_IDS)[number]

export function isAnalysisManualModuleId(value: unknown): value is AnalysisManualModuleId {
  return typeof value === 'string' && (ANALYSIS_MANUAL_MODULE_IDS as readonly string[]).includes(value)
}
