import type { SignalAnalysisEntryLike, SignalAnalysisOutcome, SignalAnalysisRequest } from './signalAnalysisRequest'

export type SignalScanPlanLike<TEntry, TModuleId extends string, TGroupType extends string> = Readonly<{
  scanned: number
  eligible: number
  skipped: Readonly<{ low: number; unreadable: number; ownedElsewhere: number }>
  batches: readonly Readonly<{ moduleId: TModuleId; groupType: TGroupType; signals: readonly TEntry[] }>[]
}>

/** 一批信号交给分析入口之后的事实：交给谁、结果是什么。 */
export type SignalsQueuedNotice<TEntry, TGroupType extends string = string> = Readonly<{
  signals: readonly TEntry[]
  outcome: SignalAnalysisOutcome
}>

export type SignalScanLogMessages = Readonly<{
  scan: string
  queryFailed: string
  batchRefused: string
  postQueueFailed: string
  notificationFailed: string
}>

export type SignalScanRunnerDependencies<
  TEntry extends SignalAnalysisEntryLike,
  TModuleId extends string = string,
  TGroupType extends string = string
> = Readonly<{
  now: () => string
  querySignals: (input: Readonly<{ asOf: string }>) => Promise<readonly TEntry[]>
  /** The caller's scan policy (module boards, evidence budget, per-module batch size). */
  plan: (entries: readonly TEntry[]) => SignalScanPlanLike<TEntry, TModuleId, TGroupType>
  requestAnalysis: (request: SignalAnalysisRequest<TEntry, TGroupType>) => Promise<SignalAnalysisOutcome>
  log: (input: Readonly<{
    level: 'info' | 'warn'
    message: string
    metadata: Readonly<Record<string, unknown>>
  }>) => Promise<void>
  /** Clear, caller-supplied log messages so this engine never knows the caller's domain vocabulary. */
  messages: SignalScanLogMessages
  /**
   * Optional domain notification phase run after the scan. Its returned counts are merged into the
   * scan's log metadata; a throw is logged and does not fail the scan. The caller owns any
   * process-local dedupe memory it needs.
   */
  notificationPhase?: (input: Readonly<{ asOf: string }>) => Promise<Readonly<Record<string, unknown>> | undefined>
  /**
   * 一批信号**已经入队**之后的通知：只在 `requestAnalysis` 返回之后调用，抛异常也不影响扫描。
   * 缺省 = 没人要这个通知，扫描照常。
   */
  onSignalsQueued?: (notice: SignalsQueuedNotice<TEntry, TGroupType>) => void
}>

/**
 * One tick's signal phase: read the derived signals once, then ask for one analysis per module.
 *
 * This is the only entry that calls analyses for module signals. The scan recomputes from the same
 * read on the next tick, so a crash costs one tick at most — at the price of the chip being visible
 * before its analysis (the chip is rendered, not scanned).
 */
export function createSignalScanRunner<
  TEntry extends SignalAnalysisEntryLike,
  TModuleId extends string = string,
  TGroupType extends string = string
>(deps: SignalScanRunnerDependencies<TEntry, TModuleId, TGroupType>) {
  return async function runSignalScan(): Promise<void> {
    let entries: readonly TEntry[]
    try {
      entries = await deps.querySignals({ asOf: deps.now() })
    } catch {
      // A dead read is reported, not swallowed into "nothing happened": the scan is the engine, and
      // a silent engine failure would look exactly like a quiet market.
      await deps.log({ level: 'warn', message: deps.messages.queryFailed, metadata: {} })
      return
    }
    const plan = deps.plan(entries)
    let queued = 0
    let refused = 0
    for (const batch of plan.batches) {
      try {
        const outcome = await deps.requestAnalysis({ signals: batch.signals, groupType: batch.groupType })
        if (outcome.state === 'queued') queued += 1
        // 入队之后才记账：这是「一条升级只入队一次」的唯一时机。
        try {
          deps.onSignalsQueued?.({ signals: batch.signals, outcome })
        } catch (error) {
          await deps.log({
            level: 'warn',
            message: deps.messages.postQueueFailed,
            metadata: { moduleId: batch.moduleId, error: error instanceof Error ? error.message : String(error) }
          })
        }
      } catch (error) {
        // One batch failing must not take the others down, but it must not vanish either: a batch
        // that disappeared leaves `queued` short by one and nothing else, and the reader who later
        // asks "why was this not analysed" would find no row, no reason and no hint that it was lost.
        refused += 1
        await deps.log({
          level: 'warn',
          message: deps.messages.batchRefused,
          metadata: { moduleId: batch.moduleId, signalCount: batch.signals.length, error: error instanceof Error ? error.message : String(error) }
        })
      }
    }
    // 通知相位：失败不吞：它和扫描本身一样，是「有没有说过」的事实。
    let notifications: Readonly<Record<string, unknown>> | undefined
    if (deps.notificationPhase !== undefined) {
      try {
        notifications = await deps.notificationPhase({ asOf: deps.now() })
      } catch (error) {
        await deps.log({
          level: 'warn',
          message: deps.messages.notificationFailed,
          metadata: { error: error instanceof Error ? error.message : String(error) }
        })
      }
    }
    await deps.log({
      level: 'info',
      message: deps.messages.scan,
      // Counts only: no readings, no full trigger keys. The ledger is where a row explains itself.
      metadata: {
        scanned: plan.scanned, eligible: plan.eligible, queued, refused, skipped: plan.skipped,
        ...(notifications === undefined ? {} : { notifications })
      }
    })
  }
}
