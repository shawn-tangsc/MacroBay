/**
 * 辰龙的分析运行判定（C6 从产品 `contracts/analysisDshRoles` 抽出）：
 * 这些触发键/模块归宏观研究所，内容投影与产品分析路由共用这一份判据。
 *
 * 键值只在这里写一次：判定函数与 `analysis/hooks.ts` 的槽位声明都读这一份，
 * 免得两处各写一个字符串、哪天改一处另一处静默不匹配。
 */
export const MACRO_RESEARCH_MODULE_ID = 'ust-rates'

export const MACRO_RESEARCH_TRIGGER_KEYS = Object.freeze({
  /** 每日兜底：一天一次，与两条信号规则同挂 `ust-rates`。 */
  dailyMacro: 'schedule.macro.daily',
  /** 国债曲线单日变动越线（`02-ust-rates.md` 的曲线档）。 */
  curveShift: 'signal.ust-rates.curve-shift',
  /** 利率路径重定价（领先桶概率 / 隐含变动越线）。 */
  policyPathRepricing: 'signal.ust-rates.policy-path-repricing',
  /** 模块信号键前缀：未登记规则按产品口径回落模块分类。 */
  ustRatesPrefix: 'signal.ust-rates.',
  /** 读者在宏观页手动叫辰龙解读（带 `moduleId: 'ust-rates'`）。 */
  manualRefresh: 'manual.refresh',
  manualInitial: 'manual.initial'
} as const)

/**
 * 事件交易新触发（辰龙技术契约 §1 / §9.8 B5）：自动触发来源的新一类，键形 `event-trade.<phase>`。
 *
 * 键名与入队口归框架线 / briefing。辰龙 hook 按这个前缀认领到三个分析档，不再用
 * `moduleId === 'ust-rates'` 兜全量；三条旧触发在 D8 退役前仍由旧档读。
 */
export const EVENT_TRADE_TRIGGER_KEYS = Object.freeze({
  plan: 'event-trade.plan',
  conclusion: 'event-trade.conclusion',
  expiryReview: 'event-trade.expiry-review',
  prefix: 'event-trade.'
} as const)

export function eventTradePhaseOfTriggerKey(triggerKey: string): 'plan' | 'conclusion' | 'expiry-review' | undefined {
  const key = triggerKey.trim()
  if (key === EVENT_TRADE_TRIGGER_KEYS.plan) return 'plan'
  if (key === EVENT_TRADE_TRIGGER_KEYS.conclusion) return 'conclusion'
  if (key === EVENT_TRADE_TRIGGER_KEYS.expiryReview) return 'expiry-review'
  return undefined
}

export function isMacroResearchAnalysisTrigger(triggerKey: string | undefined, moduleId?: string | null): boolean {
  const key = triggerKey?.trim() ?? ''
  if (key === MACRO_RESEARCH_TRIGGER_KEYS.dailyMacro) return true
  if (key === MACRO_RESEARCH_TRIGGER_KEYS.curveShift || key === MACRO_RESEARCH_TRIGGER_KEYS.policyPathRepricing) return true
  return moduleId === MACRO_RESEARCH_MODULE_ID
}
