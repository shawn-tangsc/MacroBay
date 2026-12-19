import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'

/**
 * 「立即分析」下拉里能**空跑**的那几档（用户 2026-12-07 09:5x：点立即分析要能选跑哪一档）。
 *
 * 只有「不绑任何东西也能跑出一份判断」的档位能进这张表：
 * - 子鼠（市场状态）分两项：**盘中**六问与**每周**那份环境判断（用户 2026-12-13：子鼠的周档
 *   也要能从立即分析手动跑一次）；两项分列是因为读者要的是两份不同的判断，合成一项时点下去
 *   只会跑其中一套，另一套永远点不到。
 * - 寅虎（恐惧贪婪）、未羊（资金面）、戌狗（永续持仓）按当前快照就能跑；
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
  /**
   * 子鼠的**每周**那一份（用户 2026-12-13 拍板；Chief 定口径）：
   *
   * 它与定时周档**共用同一个触发键**（`market-state.weekly.<ISO周>`）、同一个 moduleId
   * （`market-state`）、同一套题面与原因码——选档、账本、到期核验因此都不另开一套。
   * 手动跑出来的就是本周那份判断：同一周已有运行不再新增（返回 not-due）。
   */
  'market-state-weekly',
  'fear-greed',
  'capital',
  'open-interest',
  'scheduledOpen'
] as const)

export type AnalysisRunTargetKey = (typeof ANALYSIS_RUN_TARGET_KEYS)[number]

/**
 * 手动入口里**不对应模块 id** 的那一档：周档。
 *
 * 它是一个「运行形状」，不是模块名——运行行上的 `moduleId` 仍是 `market-state`（与定时周档
 * 逐字相同），差别只在触发键是周档键。所以它不放进 `ANALYSIS_MANUAL_MODULE_IDS`（那张表是
 * 模块 id 的白名单），而是单独一枚、由 IPC 在入队前认出来走周档那一跳。
 */
export const ANALYSIS_WEEKLY_REGIME_RUN_TARGET = 'market-state-weekly' as const

/**
 * 选了哪一档 → 运行请求里带的值。
 *
 * 酉鸡（定时盘口）**不带模块**：那正是今天「立即分析」的形状（`manual.refresh` + 无模块 → 酉鸡），
 * 默认项因此不是新行为，是原行为。周档带的是上面那枚运行形状，由 IPC 换成本周的周档键。
 */
export function analysisRunTargetModuleId(target: AnalysisRunTargetKey): AnalysisManualRunTarget | undefined {
  // 模块档与周档都是恒等转换（酉鸡不带模块），不抛、不回落。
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

/**
 * 手动入口能带的值：模块 id 闭集，加周档那枚运行形状。
 *
 * 两者一起才叫「白名单」：只认模块 id 会让周档那一项被当成非法请求（读者点了没反应），
 * 而把周档塞进模块 id 闭集，会让别处把一枚不是模块的值当成模块用。
 */
export type AnalysisManualRunTarget = AnalysisManualModuleId | typeof ANALYSIS_WEEKLY_REGIME_RUN_TARGET

export function isAnalysisManualModuleId(value: unknown): value is AnalysisManualModuleId {
  return typeof value === 'string' && (ANALYSIS_MANUAL_MODULE_IDS as readonly string[]).includes(value)
}

export function isAnalysisManualRunTarget(value: unknown): value is AnalysisManualRunTarget {
  return isAnalysisManualModuleId(value) || value === ANALYSIS_WEEKLY_REGIME_RUN_TARGET
}
