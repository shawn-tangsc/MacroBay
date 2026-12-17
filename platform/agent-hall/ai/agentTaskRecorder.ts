/**
 * 留痕记录器（转发层与分段句柄共用）：默认走平台机械层，用例里可注入假实现来数行。
 *
 * 放在单独文件是因为两个入口（`runAgentTask` 与 `beginAgentTask`）都要用同一份，
 * 两边各自维护一份注入点就会漂。
 */
import {
  appendNextVersion as appendNext,
  recordWork as record,
  type WorkRecordInputWithoutMechanics,
  type WorkRecordResult
} from '../runtime/records'

export type AgentTaskRecorder = Readonly<{
  write: (input: WorkRecordInputWithoutMechanics) => WorkRecordResult
  versioned: (input: WorkRecordInputWithoutMechanics) => WorkRecordResult
  now: () => string
}>

let recorder: AgentTaskRecorder | null = null

export function configureAgentTaskRecorderForTests(next: AgentTaskRecorder | null): void {
  recorder = next
}

export function currentAgentTaskRecorder(): AgentTaskRecorder {
  if (recorder !== null) return recorder
  return { write: record, versioned: appendNext, now: () => new Date().toISOString() }
}
