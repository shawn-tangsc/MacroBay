/**
 * 编排器里两段「只为留痕」的代码，抽出来让 `analysisOrchestrator.ts` 不长行（它是基线文件）：
 *
 * 1. `MI_ANALYSIS_RULE_NOT_APPLICABLE`：校验判出「这一跑不适用」的规则，打一条 marker；
 * 2. `MI_ANALYSIS_STORAGE_FAILED`：`line.persist` 抛错时，把原因原样打出来再交给调用方判失败——
 *    从前那里是裸 catch，一个版本号撞唯一键查了两轮才定位（2026-11-29）。
 *
 * 两段都**不是闸门**：只打日志、不改返回值。`persistRunWithDiagnostics` 只把「成了/没成」告诉调用方。
 */
import { analysisDiagnosticLog } from './analysisDiagnosticLog'

export function logRulesNotApplicable(runId: string, rules: readonly unknown[]): void {
  if (rules.length === 0) return
  console.log(JSON.stringify({
    marker: 'MI_ANALYSIS_RULE_NOT_APPLICABLE',
    analysisRunId: runId,
    rules
  }))
}

/**
 * 跑一次落库；失败时把**真实异常**留下来，并把一句可查的细节交回调用方。
 *
 * 2026-12-11 的教训：12 条新闻分析全部 `analysis-storage-failed`，而日志里一条异常都没有——
 * 因为这里用的是裸 `console.log`，平台日志只收它自己的口写出的行。于是「哪一步、什么约束」
 * 事后完全查不出来。现在：
 * - 走平台诊断口（`analysisDiagnosticLog`）落一行，带 marker、runId、message、stack 前 3 行；
 * - 返回 `detail`（异常消息截断），调用方写进运行的 `failure_detail_code`，从库里就能查；
 * - 仍然只打日志、不改判据：落库失败照旧按原来的失败码收尾。
 */
export async function persistRunWithDiagnostics(runId: string, persist: () => Promise<void>): Promise<
  Readonly<{ ok: true }> | Readonly<{ ok: false; detail?: string }>
> {
  try {
    await persist()
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const stack = error instanceof Error && typeof error.stack === 'string'
      ? error.stack.split('\n').slice(0, 3).join(' | ')
      : ''
    const detail = message.replace(/\s+/gu, ' ').slice(0, 120)
    const line = JSON.stringify({
      marker: 'MI_ANALYSIS_STORAGE_FAILED',
      analysisRunId: runId,
      message,
      ...(stack === '' ? {} : { stack }),
      ...(detail === '' ? {} : { detail })
    })
    console.log(line)
    // 平台日志口：桌面 logs/app.log 只收这一路（裸 console 不进）。
    analysisDiagnosticLog()?.('warn', 'analysis-storage-failed', { line })
    return { ok: false, ...(detail === '' ? {} : { detail }) }
  }
}
