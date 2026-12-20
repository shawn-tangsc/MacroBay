/**
 * 产品旧路径转发壳（2026-12-20）：触发状态投影已迁入 `capabilities/market-open/analysis/`。
 * 证据解析的领域选项（模块闭集、成员上限）仍由产品装配绑定，经本壳转交能力。
 */
import {
  projectTriggerStatus as projectTriggerStatusInCapability,
  type TriggerStatus,
  type TriggerStatusRow,
  type TriggerStatusRun
} from '@capabilities/market-open'
import { signalEvidenceOptions } from '../signals/moduleSignalEvidence'

export {
  isExplainableTriggerKey,
  signalBasisOfKey,
  triggerStatusPolicy
} from '@capabilities/market-open'
export type { TriggerStatus, TriggerStatusRow, TriggerStatusRun }

export function projectTriggerStatus(
  rows: readonly TriggerStatusRow[] | undefined,
  run: TriggerStatusRun | undefined,
  timeZone: string
): TriggerStatus | null {
  return projectTriggerStatusInCapability(rows, run, timeZone, signalEvidenceOptions())
}
