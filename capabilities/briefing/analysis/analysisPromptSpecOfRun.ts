import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { AnalysisRunContext, AnalysisHookRegistry, AnalysisPromptSpec } from '@platform/ai/analysis-run/contracts/hooks'

/**
 * DSH 作者任务路径：按本档 hook 取提示词材料（`hooks.buildPrompt`）。
 *
 * 只给 `buildAuthorMessages` 透传 `profileId / outputContract / sections`；缺 hook 或
 * buildPrompt 抛错返回 undefined，沿用旧任务消息（不阻断旧路径，新档缺 spec 会在校验处显式失败）。
 */
export async function promptSpecOfRun(
  registry: AnalysisHookRegistry,
  run: AnalysisRun,
  ports: Readonly<{
    now: string
    timeZone: string
    getLanguage?: AnalysisRunContext['getLanguage']
  }>
): Promise<AnalysisPromptSpec | undefined> {
  const hooks = registry.resolve({
    triggerKey: run.triggerKey,
    moduleId: run.moduleId ?? null,
    triggerEventKey: run.triggerEventKey ?? null,
    analysisKind: run.analysisKind
  })?.hooks
  if (hooks === undefined) return undefined
  try {
    return await hooks.buildPrompt({
      run,
      now: ports.now,
      timeZone: ports.timeZone,
      ...(ports.getLanguage === undefined ? {} : { getLanguage: ports.getLanguage })
    })
  } catch {
    return undefined
  }
}
