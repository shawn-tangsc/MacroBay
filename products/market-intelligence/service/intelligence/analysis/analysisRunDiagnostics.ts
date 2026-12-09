/**
 * 编排器里两段「只为留痕」的代码，抽出来让 `analysisOrchestrator.ts` 不长行（它是基线文件）：
 *
 * 1. `MI_ANALYSIS_RULE_NOT_APPLICABLE`：校验判出「这一跑不适用」的规则，打一条 marker；
 * 2. `MI_ANALYSIS_STORAGE_FAILED`：`line.persist` 抛错时，把原因原样打出来再交给调用方判失败——
 *    从前那里是裸 catch，一个版本号撞唯一键查了两轮才定位（2026-11-29）。
 *
 * 两段都**不是闸门**：只打日志、不改返回值。`persistRunWithDiagnostics` 只把「成了/没成」告诉调用方。
 */
export function logRulesNotApplicable(runId: string, rules: readonly unknown[]): void {
  if (rules.length === 0) return
  console.log(JSON.stringify({
    marker: 'MI_ANALYSIS_RULE_NOT_APPLICABLE',
    analysisRunId: runId,
    rules
  }))
}

/** 跑一次落库；失败时留 marker 并返回 false（调用方按原来的失败码收尾）。 */
export async function persistRunWithDiagnostics(runId: string, persist: () => Promise<void>): Promise<boolean> {
  try {
    await persist()
    return true
  } catch (error) {
    console.log(JSON.stringify({
      marker: 'MI_ANALYSIS_STORAGE_FAILED',
      analysisRunId: runId,
      message: error instanceof Error ? error.message : String(error)
    }))
    return false
  }
}
