/**
 * 运行中止原因的闭集：与共享契约 `SIGNAL_ANALYSIS_STOP_REASONS` 同值。
 * 平台不 import 能力层，本文件保留同一组常量供信号分析状态投射使用。
 */
const SIGNAL_ANALYSIS_STOP_REASONS = Object.freeze([
  'run-cancelled',
  'run-superseded',
  'run-unrecognized',
  'run-expired'
] as const)

/** 四个中止码按闭集顺序取名：投射器只用这些常量，拼错或新增域外码都编译不过。 */
const [RUN_CANCELLED, RUN_SUPERSEDED, RUN_UNRECOGNIZED, RUN_EXPIRED] = SIGNAL_ANALYSIS_STOP_REASONS

export type SignalSeverity = 'low' | 'medium' | 'high'

/**
 * 「这条信号的分析走到哪一步」——牌子上的字段。
 *
 * 两件事必须分开，因为它们对应两种不同的读者动作：**你关掉了**（去设置打开）、**系统跑出来的
 * 结果**（等它跑完，或者看它为什么没成）。合成一句，读者就不知道该开还是该等。
 *
 * 状态只从账本来，且只取该 `changeHash` 的最新一行：先被冷却挡下、后来分析成功，显示的是成功
 * 那次，不回退。没有行不等于「没分析」——低档信号按设计永不写行（每个 tick 一行会把读口淹掉），
 * 它必须判成 `skipped` 并给一个固定原因，否则读者会一直等一条永远不会来的分析。
 */
export type SignalAnalysisStateView = Readonly<{
  /** 读者自己在设置里关了自动分析。读设置，不读账本——账本清空后它也不能变。 */
  analysisOffByReader: boolean
  analysisState: 'not-triggered' | 'queued' | 'published' | 'skipped' | 'failed' | 'stopped'
  /**
   * `skipped` / `failed` / `stopped` 必填。
   *
   * 停下来的运行不是失败：读者关窗、被更新的一次取代，都不是「它坏了」。第六态只加一个，
   * 原因分四句：`run-cancelled` / `run-superseded` / `run-unrecognized` / `run-expired`
   *（最后一句是「跑过但超过保存期」，别再按三句写）。
   */
  analysisReason?: string
}>

/** One latest ledger row per change hash, as the store returns it. */
export type SignalTriggerLedgerState = Readonly<{
  changeHash: string
  decision: 'queued' | 'skipped' | 'recorded'
  reasonCode: string
  /** Null until the run exists; a queued row without one has not produced anything yet. */
  analysisRunId: string | null
  /**
   * 这一行代表的其他腿（各腿自己的去重键）。一次运行只写一行，主信号之外的腿靠它找到这一行。
   * 老行没有这一项：那时只按主键读，行为与加这项之前一致。
   */
  memberKeys?: readonly string[]
}>

export type SignalAnalysisRunState = Readonly<{
  /** The store's own status union; anything this projection does not know reads as `stopped`. */
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'invalid-output' | 'cancelled' | 'stale' | 'superseded' | 'skipped' | string
  failureCode: string | null
}>

export const signalAnalysisStatePolicy = Object.freeze({
  version: 'signalAnalysisState.v1',
  /** 中止原因闭集：投射器与码表守卫同读一份，新增/拼错一个字都编译不过。 */
  stopReasons: SIGNAL_ANALYSIS_STOP_REASONS,
  /** The low mark never writes a row, so its reason is a constant rather than a stored code. */
  lowSeverityReason: 'signal-low-marker-only' as const,
  /**
   * 读数拿不到时牌子上的那一句。**全模块一个词**，不按模块各造一个：读者要的是「拿不到」，
   * 不是「哪个模块的拿不到」。
   *
   * 它不是账本码：`unavailable` 的信号在扫描阶段就被滤掉（`signalScan`），永远不会写行。
   * 所以它不进时间轴闭集、也不进 IPC 白名单；文案在 `signalAnalysis.boardReasons` 那张牌子的表里。
   */
  readinessUnavailableReason: 'signal-readiness-unavailable' as const
})

export function projectSignalAnalysisState(input: Readonly<{
  severity: SignalSeverity
  /** The latest row for this change hash, or `undefined` when there is none. */
  row: SignalTriggerLedgerState | undefined
  /** The run the row points at, when it points at one. */
  run: SignalAnalysisRunState | undefined
  /**
   * 这条信号的读数状态。`unavailable` = 这一拍没读到 → 牌子上必须说「拿不到」，不能说「还没触发」。
   * 缺省按 `available` 处理：老调用点没有这一维时，行为与加它之前一致。
   */
  readiness?: 'available' | 'unavailable'
  analysisOffByReader?: boolean
}>): SignalAnalysisStateView {
  // The setting rides along and is never guessed from the ledger: a read that found no row must not
  // turn "you switched it off" into "the system has not run it". The state is still computed,
  // because a value the renderer hides is cheaper than a sentinel it has to interpret.
  const analysisOffByReader = input.analysisOffByReader ?? false
  const { row, run } = input
  // 拿不到读数排在最前：它连账本行都不该有，而「没有行」下面的两支会把它说成「还没触发」或
  // 「这条不够格」——两种都是把「拿不到」说成「没有」，读者会等一件永远不会来的事。
  if (input.readiness === 'unavailable') {
    return { analysisOffByReader, analysisState: 'skipped', analysisReason: signalAnalysisStatePolicy.readinessUnavailableReason }
  }
  if (!row) {
    // No row is two different facts, and the ordering matters: a low mark is a property of the rule,
    // not a decision that was recorded, so it is judged before "nothing happened yet".
    return input.severity === 'low'
      ? { analysisOffByReader, analysisState: 'skipped', analysisReason: signalAnalysisStatePolicy.lowSeverityReason }
      : { analysisOffByReader, analysisState: 'not-triggered' }
  }
  if (row.decision === 'skipped') {
    return { analysisOffByReader, analysisState: 'skipped', analysisReason: row.reasonCode }
  }
  // 账本行 15 天、运行行 14 天：中间那段时间账本还在、运行已经按年龄清掉了。那时 `run` 取不到，
  // 但这不是「还在排队」——它跑过、记录过期了。说成排队，读者会等一件永远不会再来的事。
  if (!run) {
    return row.analysisRunId
      ? { analysisOffByReader, analysisState: 'stopped', analysisReason: RUN_EXPIRED }
      : { analysisOffByReader, analysisState: 'queued' }
  }
  if (run.status === 'queued' || run.status === 'running') {
    return { analysisOffByReader, analysisState: 'queued' }
  }
  if (run.status === 'succeeded') return { analysisOffByReader, analysisState: 'published' }
  if (run.status === 'failed' || run.status === 'invalid-output') {
    return { analysisOffByReader, analysisState: 'failed', analysisReason: run.failureCode ?? undefined }
  }
  // 正常跳过（例如新闻权重评分有效但低于门槛，2026-12-20）：不是失败，原因码仍用失败码表里的那一句。
  if (run.status === 'skipped') {
    return { analysisOffByReader, analysisState: 'skipped', analysisReason: run.failureCode ?? undefined }
  }
  // 停下来的运行：不是失败，也不是「还没轮到」。
  if (run.status === 'cancelled') return { analysisOffByReader, analysisState: 'stopped', analysisReason: RUN_CANCELLED }
  if (run.status === 'superseded') {
    return { analysisOffByReader, analysisState: 'stopped', analysisReason: RUN_SUPERSEDED }
  }
  // 事件过时效（2026-12-20）：单独给停止原因（自己的 failureCode，如 `analysis-event-stale`），
  // 不能读成「被更新的一次取代」——两件事都不是失败，但读者该看到的句子不同。
  if (run.status === 'stale') {
    return { analysisOffByReader, analysisState: 'stopped', analysisReason: run.failureCode ?? RUN_EXPIRED }
  }
  // 判定不了就说不出来：不猜成「没成」（诬告），也不猜成「在等」（让人白等）。缺陷由这个码标记。
  return { analysisOffByReader, analysisState: 'stopped', analysisReason: RUN_UNRECOGNIZED }
}

/**
 * The state for a whole screenful of signals, keyed by `changeHash`.
 *
 * Deliberately a map **beside** the signals, never a field inside one: a signal is the rule's
 * product, the analysis state is the run's, and a field tucked into `SignalWithWindow` would read as
 * "signals carry their runs" to the next person. One batch, one query, no per-chip lookup.
 */
export function projectSignalAnalysisStates(input: Readonly<{
  /**
   * One record per signal, hash and severity from the same source.
   *
   * Two parallel maps (`changeHashes` + `severities`) could disagree, and the default that covered a
   * missing entry (`?? 'high'`) turned a caller's mistake into "not triggered" on the chip — the
   * reader then waits for an analysis that was never going to come.
   */
  signals: readonly Readonly<{ changeHash: string; severity: SignalSeverity; readiness?: 'available' | 'unavailable' }>[]
  /** Latest ledger row per hash, from the one batch query. */
  rows: readonly SignalTriggerLedgerState[]
  /** The run each row points at, when it points at one. */
  runs: Readonly<Record<string, SignalAnalysisRunState>>
  analysisOffByReader?: boolean
}>): Readonly<Record<string, SignalAnalysisStateView>> {
  const byHash = new Map(input.rows.map(row => [row.changeHash, row]))
  // 一次运行只写一行（主信号那一条），同批其余腿按行上记录的成员键找到同一行。行按新到旧给，
  // 所以同一条腿被两行认领时取新的那次——「不回退」这条对成员键同样成立。
  for (const row of input.rows) {
    for (const key of row.memberKeys ?? []) if (!byHash.has(key)) byHash.set(key, row)
  }
  const states: Record<string, SignalAnalysisStateView> = {}
  for (const { changeHash, severity, readiness } of input.signals) {
    const row = byHash.get(changeHash)
    states[changeHash] = projectSignalAnalysisState({
      severity,
      row,
      run: row?.analysisRunId ? input.runs[row.analysisRunId] : undefined,
      ...(readiness === undefined ? {} : { readiness }),
      ...(input.analysisOffByReader === undefined ? {} : { analysisOffByReader: input.analysisOffByReader })
    })
  }
  return states
}
