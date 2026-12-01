/**
 * 冻结出来的运行该链哪一条账本行——它决定 `triggerReasonOf(runId)` 查不查得到「为什么跑」。
 *
 * 两条来源，顺序固定：
 * 1. **信号尝试自己那行**（`attemptLedgerId`）：触发线先写行、后入队，id 随载荷一路带进来；
 * 2. **闸门刚写的那行**（`decisionRowId`）：盘口与日历不是「先写行」，它们的行是意义闸门写的，
 *    那时运行还不存在，所以在 `runs.enqueue` 之后用这个 id 补链接。
 *
 * 没有这一层，盘口运行永远查不到原因码，推送就回落到「信号键正则」→ `schedule.*` 不匹配 → 不推：
 * 2026-12-01 真库里 40 条盘口账本行的 `analysis_run_id` 全是 NULL，就是这么来的。
 */
export function marketAnalysisLedgerRowForRun(
  input: Readonly<{ attemptLedgerId?: string; decisionRowId?: string | null }>
): string | undefined {
  if (input.attemptLedgerId !== undefined) return input.attemptLedgerId
  return input.decisionRowId ?? undefined
}
