/**
 * 辰龙的分析运行判定（C6 从产品 `contracts/analysisDshRoles` 抽出）：
 * 这些触发键/模块归宏观研究所，内容投影与产品分析路由共用这一份判据。
 */
export function isMacroResearchAnalysisTrigger(triggerKey: string | undefined, moduleId?: string | null): boolean {
  const key = triggerKey?.trim() ?? ''
  if (key === 'schedule.macro.daily') return true
  if (key === 'signal.ust-rates.curve-shift' || key === 'signal.ust-rates.policy-path-repricing') return true
  return moduleId === 'ust-rates'
}
