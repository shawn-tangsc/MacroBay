import { analysisDiagnosticLog } from './analysisDiagnosticLog'

/**
 * 结论推送留痕（从编排器抽出，那份文件贴着体积门禁）。
 *
 * 2026-12-08 之前这里只 `console.log`：主进程 stdout 不落 `app.log`，于是「没推 / 被拒 / 跳过」
 * 事后一条都查不到（真机核过：`app.log` 里 `MI_ANALYSIS_` 出现 0 次，而对话 marker 必然发过）。
 * 现在分两条腿：
 * - 模块装配时登记过产品日志（`analysisDiagnosticLog()`）→ 写 `app.log`（warn 给失败、info 给跳过）；
 * - 没登记（headless / 窄测试）→ 退回 stdout，形态与原来一致，事实不丢。
 */
export type PushDiagnosticEntry = Readonly<{
  marker: string
  runId: string
  stage: string
  reason?: string
  error?: string
}>

/** 落产品日志；没登记就退回 stdout（原来那条路径，测试与 headless 靠它）。 */
export function pushDiagnosticToAnalysisLog(entry: PushDiagnosticEntry): void {
  const log = analysisDiagnosticLog()
  if (log === undefined) {
    console.log(JSON.stringify(entry))
    return
  }
  log(entry.marker.endsWith('_FAILED') ? 'warn' : 'info', entry.marker, {
    runId: entry.runId,
    stage: entry.stage,
    ...(entry.reason === undefined ? {} : { reason: entry.reason }),
    ...(entry.error === undefined ? {} : { error: entry.error })
  })
}

/** 默认出口（等价于「没登记产品日志」那一条腿）：console 的 `MI_*` marker。 */
export function defaultPushDiagnostic(entry: PushDiagnosticEntry): void {
  console.log(JSON.stringify(entry))
}
