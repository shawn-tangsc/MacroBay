/**
 * 一次分析运行（= 一个智能体任务）的换段边界（2026-12-24 收口）。
 *
 * 用户 2026-12-24 定：**所有智能体的任务，每次任务开始前都先开一段干净 part 清上下文，
 * 没有特例**；同一任务内的多问链共用这一段，任务之间不共享（旧段留档不删）。
 *
 * 为什么需要这一层：换 part 只能发生在**上一单完全结束之后、下一单第一问发出之前**。
 * 多问链的 taskId 是 `${runId}:q1`、`:q2`……，按 taskId 记账会在链中间换掉会话，
 * 后面几问就没有前文可承接（2026-12-13 真库三条寒暄回答的根因）。现在按 runId 记账，
 * 一次 run 只换一次。
 *
 * 边界按 **bot 分桶**（2026-12-24）：`activeRunId` 原来是单全局，两个 bot 并发分析时
 * 后一条会被判 `skip-active`、吃不到换段；不同 bot 的会话互不影响，必须各自记账。
 * - 一次 run 由平台 `lifecycle.ts` 在真正开始/结束时登记（begin/end），覆盖单次任务与多问链；
 * - 第一问前 claim 一次许可并把它绑定到该 bot；同 run 后续问题（含自审、修复轮）一律 skip；
 * - 同一个 bot 已有另一条 run 在跑 → `skip-active`（不切别人的会话，只记日志、照常跑）；
 * - 没有显式 begin 的直接调用（如热点线、ask_bot）也按 runId 只 claim 一次，不阻塞。
 */

export type FreshPartClaim = 'claim' | 'skip-active' | 'skip-claimed' | 'skip-disabled'

/** 显式登记过的 run（平台 lifecycle 调用 begin；end 时撤掉）。 */
const activeRuns = new Set<string>()
/** botId → 正在占用该 bot 会话的 runId（claim 时绑定，end 时撤掉）。 */
const activeByBot = new Map<string, string>()
/** runId → botId（end 时按 run 找到对应 bot 的占用）。 */
const runBot = new Map<string, string>()
/** 已经换过段的 runId。没有 end 的直接调用用有界集合兜底，避免无限增长。 */
const claimed = new Set<string>()
/** (runId, botId) → 这一段换出来的新 part sessionId（同一任务链后续各问要显式发到它）。 */
const freshSessions = new Map<string, string>()
const MAX_CLAIMED = 500

function claimKeyOf(runId: string, botId: string): string {
  return `${botId}\u0000${runId}`
}

/** 整条 run 开始：登记这一条运行（不抢占别的 bot）。 */
export function beginAnalysisRun(runId: string): boolean {
  activeRuns.add(runId)
  return true
}

/** 平台任务边界（`authorLane.ts`）用的名字：开始登记这一条 run。 */
export function beginFreshPartRun(runId: string): boolean {
  return beginAnalysisRun(runId)
}

/** 整条 run 结束：撤掉该 run 的占用与换段记账（下一次运行会重新 claim）。 */
export function endAnalysisRun(runId: string): void {
  activeRuns.delete(runId)
  const botId = runBot.get(runId)
  if (botId !== undefined) {
    if (activeByBot.get(botId) === runId) activeByBot.delete(botId)
    runBot.delete(runId)
  }
  for (const key of [...claimed]) {
    if (key.endsWith(`\u0000${runId}`)) claimed.delete(key)
  }
  for (const key of [...freshSessions.keys()]) {
    if (key.endsWith(`\u0000${runId}`)) freshSessions.delete(key)
  }
}

/** 平台任务边界（`authorLane.ts`）用的名字：结束并撤掉这一条 run 的换段记账。 */
export function endFreshPartRun(runId: string): void {
  endAnalysisRun(runId)
}

/**
 * 这一问要不要换 part：
 * - 同一个 bot 已有另一条 run 占着 → 不换（不许切别人的会话）；
 * - 本 run 已经换过 → 不换（多问链中途一律不换）；
 * - 否则给一次许可（只给一次）。
 */
export function claimFreshPartForRun(runId: string, botId: string): FreshPartClaim {
  const activeForBot = activeByBot.get(botId)
  if (activeForBot !== undefined && activeForBot !== runId) return 'skip-active'
  const key = claimKeyOf(runId, botId)
  if (claimed.has(key)) return 'skip-claimed'
  claimed.add(key)
  if (claimed.size > MAX_CLAIMED) {
    const oldest = claimed.values().next().value
    if (oldest !== undefined) claimed.delete(oldest)
  }
  if (activeRuns.has(runId)) {
    activeByBot.set(botId, runId)
    runBot.set(runId, botId)
  }
  return 'claim'
}

/** 这个 run 已经换出来的新 part sessionId（没换过/没成功 → undefined）。 */
export function freshPartSessionOf(runId: string, botId: string): string | undefined {
  return freshSessions.get(claimKeyOf(runId, botId))
}

/** 记下这个 run 换出来的新 part sessionId：同一任务链后续各问都发到它，不再让服务端猜当前 part。 */
export function rememberFreshPartSession(runId: string, botId: string, sessionId: string): void {
  freshSessions.set(claimKeyOf(runId, botId), sessionId)
  if (freshSessions.size > MAX_CLAIMED) {
    const oldest = freshSessions.keys().next().value
    if (oldest !== undefined) freshSessions.delete(oldest)
  }
}

/** 旧名兼容（新闻线）：等价于 `beginAnalysisRun`。 */
export function beginNewsAnalysisRun(runId: string): boolean {
  return beginAnalysisRun(runId)
}

/** 旧名兼容（新闻线）：等价于 `endAnalysisRun`。 */
export function endNewsAnalysisRun(runId: string): void {
  endAnalysisRun(runId)
}

/** 旧名兼容（新闻线）：没有 botId 时按申猴角色键兜底。 */
export function claimFreshPartForNewsRun(runId: string, botId: string = 'news-sentiment'): FreshPartClaim {
  return claimFreshPartForRun(runId, botId)
}

/** 只给用例：清空边界，避免文件之间互相影响。 */
export function resetNewsRunContextForTest(): void {
  activeRuns.clear()
  activeByBot.clear()
  runBot.clear()
  claimed.clear()
  freshSessions.clear()
}
