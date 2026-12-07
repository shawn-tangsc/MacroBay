import type { SignalEvidence } from '../../../contracts/moduleSignalEvidence'
import { parseSignalEvidence } from '../../../contracts/moduleSignalEvidence'
import type { AnalysisOrchestratorRepository } from './analysisOrchestratorRepository'

/**
 * 多轮问答开始前，这次运行自己带的「触发输入」（2026-12-07 从编排器抽出来）。
 *
 * 三种互相排斥的来源，判据只在这里：
 * - **自动信号**（`signal.ust-rates.*`）：读这次运行自己的 `queued` 账本行；读不到就要求这两问写具名缺口。
 * - **手动宏观解读**（`manual.refresh` + `ust-rates`）：没有账本行、没有越线事件，给「当前读数与门槛」对照，
 *   并标明未越线、不是触发证据。
 * - **其余档**：什么都不带。
 *
 * 抽出来的理由不是「编排器太长」：这三种输入各自有出处（账本 / 快照 / 无），放在一起读，
 * 谁在什么条件下注入就是一处判据；散在调用处写会变成两三种写法。
 */
export type DialogueTriggerInputs = Readonly<{
  triggerEvidence?: SignalEvidence
  triggerBriefRequired?: true
  /** 读者手动发起（没有账本行）：题面写「这次是你手动发起的」，不许安一个触发理由。 */
  triggerBriefManual?: true
  manualRatesBrief?: true
}>

/** 手动宏观解读：没有信号、但读者主动要了一份解读。 */
export function isManualMacroRun(run: Readonly<{ triggerKey?: string; moduleId?: string | null }>): boolean {
  return run.triggerKey === 'manual.refresh' && run.moduleId === 'ust-rates'
}

/**
 * 这次运行该带哪些触发输入。`calendarEvent` 是档位判据（只有辰龙那档才有阈值这一说）。
 */
export function dialogueTriggerInputsOf(
  repository: AnalysisOrchestratorRepository,
  run: Readonly<{ id: string; eventGroupId: string; triggerKey?: string; moduleId?: string | null }>,
  calendarEvent: boolean,
  /**
   * 这一档要不要账本触发读数（`SessionProfile.triggerBrief`）。
   *
   * 辰龙（发布解读）从它自己的分支走；寅虎要它进第一问（「刚刚发生了什么」）。读者手动发起时
   * 账本里没有行，这时给的是 `triggerBriefManual`——那句话是事实，不是缺口。
   */
  wantsTriggerBrief = false
): DialogueTriggerInputs {
  if (calendarEvent) {
    if (isManualMacroRun(run)) return { manualRatesBrief: true }
    if ((run.triggerKey ?? '').startsWith('signal.ust-rates.')) {
      const evidence = readRunTriggerEvidence(repository, run)
      return evidence === null ? { triggerBriefRequired: true } : { triggerEvidence: evidence }
    }
    return {}
  }
  if (!wantsTriggerBrief) return {}
  // 手动发起（含读者重跑这一档）：没有账本行，写「这次是你手动发起的」，不判缺口。
  if ((run.triggerKey ?? '').startsWith('manual.')) return { triggerBriefManual: true }
  const evidence = readRunTriggerEvidence(repository, run)
  return evidence === null ? { triggerBriefRequired: true } : { triggerEvidence: evidence }
}

/**
 * 这次运行自己的触发证据（账本那一行）：`queued` 行的 `evidence_json` 里就有规则 id、
 * 触发值与阈值、观测时刻。读不到返回 `null`——调用方据此写具名缺口，**不重算、不补默认值**。
 */
function readRunTriggerEvidence(
  repository: AnalysisOrchestratorRepository,
  run: Readonly<{ id: string; eventGroupId: string }>
): SignalEvidence | null {
  const rows = repository.listTriggerLedger?.(run.eventGroupId)
  const row = rows?.find(candidate => candidate.analysisRunId === run.id && candidate.decision === 'queued')
  if (row === undefined) return null
  return parseSignalEvidence('queued', row.evidenceJson ?? null)
}
