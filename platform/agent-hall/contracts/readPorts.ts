/**
 * 殿的读口注入（B1）：通用层自己不确定数据库与装配，读口以工厂形式导出、装配处（产品 bootstrap）
 * 注册一次；平台的 `agentHall.*` IPC handler 只转发，不认识产品。
 *
 * 形状与今天的 IPC 回包一一对应（`{state:'available', ...}` / `{state:'unavailable'}` 在 handler 那层拼）。
 */
import type { WorkLogActivitySnapshot } from '../read/workLogActivity'
import type { WorkLogActorStatus } from '../contracts/workLog'
import type {
  WorkLogCompletenessReport,
  WorkLogDetail,
  WorkLogListQueryInput,
  WorkLogPage
} from '../read/workLogShapes'

export type AgentHallReadPorts = Readonly<{
  list: (input?: WorkLogListQueryInput) => WorkLogPage
  detail: (workKey: string) => WorkLogDetail
  statusSummary: (input?: { since?: string }) => readonly WorkLogActorStatus[]
  completeness: (input?: { cutoff?: string }) => WorkLogCompletenessReport
  /** 活动内存（进程内一份）；没注册内存就是 undefined——界面说「状态未知」，不画成「没人干活」。 */
  activity: () => WorkLogActivitySnapshot | undefined
}>

let ports: AgentHallReadPorts | undefined

export function registerAgentHallReadPorts(next: AgentHallReadPorts): void {
  if (ports !== undefined) throw new Error('agent-hall: read ports already registered')
  ports = next
}

export function currentAgentHallReadPorts(): AgentHallReadPorts | undefined {
  return ports
}

export function resetAgentHallReadPortsForTests(): void {
  ports = undefined
}
