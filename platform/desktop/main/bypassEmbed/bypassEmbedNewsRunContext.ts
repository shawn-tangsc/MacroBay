/**
 * 新闻分析「一次运行」的边界（2026-12-13）。
 *
 * 为什么需要这一层：换 part 只能发生在**上一单完全结束之后、下一单第一问发出之前**。
 * 多问链的 taskId 是 `${runId}:q1`、`:q2`……，按 taskId 记账会在链中间换掉会话，
 * 后面几问就没有前文可承接（2026-12-13 真库三条寒暄回答的根因）。
 *
 * 这里只记两件事：当前活跃的 runId、这次 run 是否已经换过 part。新闻轮次接线在整条链的
 * 开始/结束调用 begin/end；调用侧用 claim 拿一次许可，链中间一律 skip。
 */

let activeRunId: string | undefined
const claimed = new Set<string>()

/** 整条新闻链开始：另一条链还在跑时不抢占（它的 part 不能被切）。 */
export function beginNewsAnalysisRun(runId: string): boolean {
  if (activeRunId !== undefined && activeRunId !== runId) return false
  activeRunId = runId
  return true
}

/** 整条新闻链结束：只有当前活跃的那条能撤销自己的标记。 */
export function endNewsAnalysisRun(runId: string): void {
  if (activeRunId !== runId) return
  activeRunId = undefined
  claimed.delete(runId)
}

export type FreshPartClaim = 'claim' | 'skip-active' | 'skip-claimed' | 'skip-unregistered'

/**
 * 这一问要不要换 part：
 * - 没有 begin（不是新闻链）→ 不换；
 * - 另一条链在跑 → 不换（不许切别人的会话）；
 * - 本链已经换过 → 不换（多问链中途一律不换）；
 * - 否则给一次许可（只给一次）。
 */
export function claimFreshPartForNewsRun(runId: string): FreshPartClaim {
  if (activeRunId === undefined) return 'skip-unregistered'
  if (activeRunId !== runId) return 'skip-active'
  if (claimed.has(runId)) return 'skip-claimed'
  claimed.add(runId)
  return 'claim'
}

/** 只给用例：清空边界，避免文件之间互相影响。 */
export function resetNewsRunContextForTest(): void {
  activeRunId = undefined
  claimed.clear()
}
