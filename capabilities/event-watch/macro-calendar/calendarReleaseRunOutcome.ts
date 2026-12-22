import type { AnalysisRun } from '@capabilities/briefing/browser'
type SignalTriggerLedgerState = Readonly<{
  decision: 'queued' | 'skipped' | 'recorded'
  reasonCode: string
  analysisRunId: string | null
}>
import { isMarketCalendarAnalysisBudgetSkipReason } from './marketCalendarAnalysisDueTable'
import type { CalendarReleaseAnalysisRunOutcome } from './marketCalendarReleaseAnalysisScanJob'

/**
 * 回问一次发布分析的结局：账本那一行 + 它指向的运行行，两样合起来才是一个答案。
 *
 * 三态不够，要四态（2026-12-08 真库）：那一场美国贸易账的账本是 `skipped / 额度拒绝`、
 * `analysis_run_id` 为空，而待跑行一直是 `queued`——因为从前只看「运行行在不在」，运行行缺席一律回
 * `pending`。于是这一行要等满两小时窗口才被记成 `window-expired`，理由还写错成「一直没跑完」，
 * 页面那两小时显示的是「排队中」。
 *
 * 判据：
 * - 运行行在 → 成功/失败看它；
 * - 账本行是**额度拒绝**（闭集见 `marketCalendarAnalysisBudgetSkipReasons`）→ `refused` + 原因码，终态；
 * - 其余（还在排队、合并窗、账本已按保留期清掉）→ `pending`。**「没有答案」不许当成成功或失败。**
 */
export function calendarReleaseRunOutcome(input: Readonly<{
  dedupeKey: string
  listLatest: (dedupeKeys: readonly string[]) => readonly SignalTriggerLedgerState[]
  getRun: (runId: string) => AnalysisRun | undefined
}>): CalendarReleaseAnalysisRunOutcome {
  const [state] = input.listLatest([input.dedupeKey])
  if (state === undefined) return 'pending'
  if (state.analysisRunId === null) {
    return state.decision === 'skipped' && isMarketCalendarAnalysisBudgetSkipReason(state.reasonCode)
      ? { state: 'refused' as const, reasonCode: state.reasonCode }
      : 'pending'
  }
  const run = input.getRun(state.analysisRunId)
  if (run === undefined) return 'pending'
  if (run.status === 'succeeded') return 'succeeded'
  return run.status === 'queued' || run.status === 'running' ? 'pending' : 'failed'
}
