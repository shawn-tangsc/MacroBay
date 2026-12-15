/**
 * 手动分析请求被拒的归因（渲染层）。
 *
 * 每个能行动的原因一句，表外落兜底；**原始错误一定要留在 `app.log`**：主进程的 `console`
 * 不进日志，只有渲染层的 warn 会。2026-11-20 那次就是靠这行才查到
 * `analysis-missing-evidence:news-trigger-evidence-missing`。
 */
export type AnalysisRequestRefusal =
  | 'not-eligible' | 'not-ready' | 'provider-not-ready' | 'insufficient-evidence' | 'already-available'
  /**
   * 周档这一周已经跑过（手动与定时共用同一个周档键）：不是失败，也不再排第二次。
   * 与 `already-available` 分开：那句说的是「已有结论」，这句说的是「本周这一次已经跑过」。
   */
  | 'weekly-already-ran'
  /**
   * 内部校验没过（冻结载荷、快照形状、运行记录、模块归属）：重试通常没用，但读者要知道
   * 「这不是网络或模型的问题」。原「表外码一律 `failed`」会让界面只剩「请稍后重试」。
   */
  | 'internal-failure'
  | 'failed'

export function describeRequestRefusal(error: unknown, path: string): AnalysisRequestRefusal {
  const message = error instanceof Error ? error.message : String(error)
  // The main process' refusals are answers, not failures: it says this when a usable analysis
  // already exists, including the run it just completed.
  if (message.includes('analysis-already-available')) return 'already-available'
  // 周档一周一次：本周已有运行（无论手动还是定时）就不再新增一条预测。
  if (message.includes('analysis-weekly-already-ran')) return 'weekly-already-ran'
  // The main process answers this before its runtime is wired, which is exactly what a click
  // during a restart hits. Naming it keeps the panel from blaming the model configuration.
  if (message.includes('analysis-initial-request-unavailable')) return 'not-ready'
  // 没有可用模型：一次冻结都没排。它既不是「服务还没起来」，也不是「排不上队」。
  if (message.includes('analysis-provider-not-ready')) return 'provider-not-ready'
  // 证据建不出来（多因原始记录已不在保留期）：重试不会自己好，读者要做的是换一条最新内容。
  if (message.includes('analysis-missing-evidence')) {
    console.warn('[mi-analysis-request-refused]', JSON.stringify({ reason: 'missing-evidence', message, path }))
    return 'insufficient-evidence'
  }
  // 冻结链上的内部校验码：请求的形状没过检查，读者的动作不是「再点一次」。
  if (message.includes('analysis-invalid-job-payload') || message.includes('analysis-module-id-mismatch') ||
    message.includes('analysis-snapshot-invalid') || message.includes('analysis-run-invalid')) {
    console.warn('[mi-analysis-request-refused]', JSON.stringify({ reason: 'internal', message, path }))
    return 'internal-failure'
  }
  // 运行内失败码被后端折成请求级的 `analysis-run-rejected`（2026-12-07）：这次跑过了但没成，
  // 可以再点一次。它不该落进「认不出」那一档，否则日志里只有 unmapped、分不清是哪种。
  if (message.includes('analysis-run-rejected')) {
    console.warn('[mi-analysis-request-refused]', JSON.stringify({ reason: 'run-rejected', message, path }))
    return 'failed'
  }
  // 表外的码也留原始 name/message：不把「为什么」丢在这一层。
  console.warn('[mi-analysis-request-refused]', JSON.stringify({
    reason: 'unmapped', name: error instanceof Error ? error.name : 'unknown', message, path
  }))
  // 用的必须是 includes：渲染层拿到的是包了一层前缀的串
  // （`Error invoking remote method 'platform:product-ipc-invoke': Error: analysis-not-eligible`），
  // 严格等号永远不成立，于是「当前没有符合条件的情报」被说成「请求未成功」（2026-11-29 用户看到的那条红条）。
  if (message.includes('analysis-not-eligible')) return 'not-eligible'
  /**
   * 认不出的码仍落 `failed`（「请稍后重试」对传输、IPC、重启瞬间这类暂时性故障是对的）。
   * 但原始串一定要留在上面那行日志里：界面兜底句只管说「没成功」，而「哪一步没过」由日志回答。
   * 冻结链的四条内部校验码走上面那一档，不再落到这里。
   */
  return 'failed'
}
