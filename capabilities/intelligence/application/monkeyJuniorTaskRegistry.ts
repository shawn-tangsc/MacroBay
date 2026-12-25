import type { MonkeyMainDutyTaskKind } from '../contracts/monkeySquadStatus'

/**
 * 青尾/墨尾主职责的进程内任务登记（架构 §4.3）。
 *
 * 只在进程内存在、重启即空（状态是「此刻」）：任务进入所属 bot 车道后登记 active，
 * `finally` 清除；同一 bot 车道串行，单 active 槽。不持久化、不写库、不改任务行为。
 * 新闻分析不走这里（直接从 `mi_analysis_runs` 真实状态读），避免双写。
 */
export type MonkeyJuniorMainDutyTask = Readonly<{
  kind: MonkeyMainDutyTaskKind
  label: string
  startedAt: string
}>

type Entry = Readonly<{ task: MonkeyJuniorMainDutyTask; token: string }>

const activeTasks = new Map<string, Entry>()
let tokenSequence = 0

export function registerMonkeyJuniorTask(input: Readonly<{
  agentId: string
  kind: MonkeyMainDutyTaskKind
  label: string
  startedAt?: string
}>): () => void {
  const token = `mjt-${++tokenSequence}`
  const task: MonkeyJuniorMainDutyTask = Object.freeze({
    kind: input.kind,
    label: input.label,
    startedAt: input.startedAt ?? new Date().toISOString()
  })
  activeTasks.set(input.agentId, { task, token })
  return () => {
    const current = activeTasks.get(input.agentId)
    if (current?.token === token) activeTasks.delete(input.agentId)
  }
}

export function monkeyJuniorTaskOf(agentId: string): MonkeyJuniorMainDutyTask | undefined {
  return activeTasks.get(agentId)?.task
}

/** 只给用例清理：同一进程多次装配互不串。 */
export function resetMonkeyJuniorTasksForTests(): void {
  activeTasks.clear()
}
