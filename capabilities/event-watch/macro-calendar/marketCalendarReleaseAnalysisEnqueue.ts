import { moduleSignalPolicy, type ModuleSignal, type ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { EventGroupType, SignalWithWindow } from '@capabilities/shared-contracts'
import { withRuleWindow } from '@capabilities/shared-contracts'
import type { SignalAnalysisOutcome, SignalAnalysisService as PlatformSignalAnalysisService } from '@platform/ai/analysis-run'
import type { CalendarReleaseAnalysisEnqueue, CalendarReleaseAnalysisEnqueueOutcome } from './marketCalendarReleaseAnalysisScanJob'

/**
 * 待跑表 → 分析入队的适配（口径 §3.6 的最后一段）。
 *
 * 表里只有身份与时刻，信号形状要在这里补齐；补的是**同一场发布的同一次运行**，不是新的一件事：
 *
 * - `ruleId` 按阶段分（`release-initial` / `release-review`）：首份与复盘是同一场发布的两份分析，
 *   混成一个规则名会让账本分不清这次花的钱买的是哪一份。
 * - 去重键用**合同里那一个** `buildSignalDedupeKey`，不在这里手拼：时刻桶由 cadence 决定，
 *   散在调用点就会两次上报算出两个键，同一件事被分析两遍。
 * - `observedAt` 取 `dueAt`（到点时刻），不取「现在」：信号描述的是这件事什么时候该发生。
 * - 严重度取 `high`：能进待跑表就说明触发判据已经过了（一级 / FOMC / 偏离过线），进表即「该跑」，
 *   这里再编一档更低的严重度，只会让同一次发布在账本里显得比实际轻。
 */
import {
  calendarReleaseAnalysisDedupeKey, calendarReleaseAnalysisDueOffsetMinutesByPhase,
  calendarReleaseAnalysisRuleIdByPhase
} from './calendarReleaseAnalysisIdentity'
import { eventKeyOfReleaseKey } from './marketCalendarAnalysisDueTable'

type CalendarSignalAnalysisService = PlatformSignalAnalysisService<SignalWithWindow<ModuleSignalModuleId>, EventGroupType>

export function createCalendarReleaseAnalysisEnqueue(deps: Readonly<{
  requestAnalysis: CalendarSignalAnalysisService
}>): CalendarReleaseAnalysisEnqueue {
  return async (input) => {
    const ruleId = calendarReleaseAnalysisRuleIdByPhase[input.phase]
    const cadence = Object.freeze({ kind: 'intraday' as const, bucketMs: 15 * 60 * 1_000 })
    // 键的算法只有一份（`calendarReleaseAnalysisIdentity`）：扫描侧按同一个键回问运行结果。
    const dedupeKey = calendarReleaseAnalysisDedupeKey({ phase: input.phase, dueAt: input.dueAt })
    // 拼不出键说明时刻形状不对：抛出去让这一行留在 `pending` 由下一拍重试，绝不静默丢掉。
    if (dedupeKey === undefined) throw new Error('calendar-release-analysis:invalid-due-time')
    const signal: ModuleSignal = {
      version: moduleSignalPolicy.version,
      moduleId: 'macro-calendar',
      ruleId,
      asset: null,
      severity: 'high',
      observedAt: input.dueAt,
      cadence,
      values: {
        dueOffsetMinutes: calendarReleaseAnalysisDueOffsetMinutesByPhase[input.phase],
        // 判定时的门槛（数字）原样带下去：显示「超过 0.2pp」时不许去读今天的常量。
        // 信号 `values` 只收数字；测度键是字符串，留在待跑行那一边（账本不承载它）。
        ...(input.triggerBasis === undefined ? {} : numericBasisOf(input.triggerBasis))
      },
      dedupeKey,
      readiness: 'available',
      triggerOwner: 'module-signal'
    }
    // 窗口固定一拍：牌子说的是「这一场发布」，不跟卡片页签走。
    // 事件键随请求走：运行行靠它记住「分析的是哪一场」，校验据此要那三条读数。
    const eventKey = eventKeyOfReleaseKey(input.releaseKey)
    return toEnqueueOutcome(await deps.requestAnalysis({
      signals: withRuleWindow([signal], 1), groupType: 'macro',
      ...(eventKey === undefined ? {} : { eventKey }),
      /**
       * 被额度拒过、还在窗口内的这一行要能再交一次：额度是临时原因，下一拍可能就回来了。
       * 只把**这一次被拒的那个码**加进允许重试集合——不在这里放宽全局重试策略。
       */
      ...(input.refusedReason === undefined ? {} : { retryRefusedReasons: [input.refusedReason] })
    }))
  }
}

function toEnqueueOutcome(outcome: SignalAnalysisOutcome): CalendarReleaseAnalysisEnqueueOutcome {
  if (outcome.state === 'disabled') return 'disabled'
  if (outcome.state === 'duplicate') return 'duplicate'
  if (outcome.state === 'in-flight') return 'in-flight'
  return 'queued'
}

/** 只把数字那部分带进信号；`measureMetricKey` 留在待跑行（`values` 的数字闭集不接受字符串）。 */
function numericBasisOf(basis: Readonly<Record<string, number | string | undefined>>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(basis)) {
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
  }
  return out
}
