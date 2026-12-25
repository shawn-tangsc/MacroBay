import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'

import {
  INTELLIGENCE_MONKEY_AGENT_ID,
  intelligenceAgentRoles
} from '../agents/roles'
import { newsAnalysisAuthorOfAgentId } from '../analysis/newsAnalysisAuthors'
import type {
  MonkeySquadMember,
  MonkeySquadMemberTone,
  MonkeySquadStatus,
  MonkeySquadStatusResult,
  MonkeySquadStatusSources,
  MonkeySquadTask,
  MonkeySquadTaskKind
} from '../contracts/monkeySquadStatus'
import { monkeyJuniorTaskOf, type MonkeyJuniorMainDutyTask } from './monkeyJuniorTaskRegistry'

/**
 * 申猴班组真实状态读口（架构 §4.2/§4.3）：
 * - 名单只取 `ownerAgentId === 'zodiac-monkey'` 的角色行（不含申猴本人），按 order 排序；
 * - 状态源：新闻 run 真值（读失败/未接 → unknown，不画 idle）+ 青尾/墨尾主职责进程内任务登记；
 * - 任务标题只给真实可得的（新闻 run 的冻结快照触发事实标题；非新闻只给真实 label），拿不到省略。
 */
export type MonkeySquadRunRow = Readonly<{
  id: string
  status: string
  queuedAt?: string
  startedAt?: string | null
  assignedAuthorAgentId?: string | null
  authorBotId?: string | null
  analysisKind?: string
  moduleId?: string | null
  snapshotId?: string
  eventGroupId?: string
  triggeredItemId?: string
}>

export type MonkeySquadSnapshotRow = Readonly<{
  id?: string
  trigger?: Readonly<{ itemId?: string }>
  facts?: readonly Readonly<{ factId?: string; subjectLabel?: string }>[]
}>

export type MonkeySquadStatusRepository = Readonly<{
  listRuns?: () => readonly MonkeySquadRunRow[]
  getSnapshot?: (id: string) => MonkeySquadSnapshotRow | undefined
  listSnapshots?: (eventGroupId: string) => readonly MonkeySquadSnapshotRow[]
}>

export type MonkeySquadStatusReaderInput = Readonly<{
  repository?: MonkeySquadStatusRepository
  now?: () => string
  roles?: readonly CapabilityAgentRoleRow[]
  /** 省略 = 用进程内任务登记；`null` = 登记表未接（对应成员 unknown，不当空闲）。 */
  readMainDutyTask?: ((agentId: string) => MonkeyJuniorMainDutyTask | undefined) | null
}>

function jobNameOf(role: CapabilityAgentRoleRow): { zh: string; en: string } {
  if (role.moduleName !== undefined && role.moduleName.trim() !== '') {
    const zh = role.moduleName.trim()
    const en = role.moduleNameEn?.trim()
    return { zh, en: en === undefined || en === '' ? zh : en }
  }
  const parts = role.title.split('·').map((part) => part.trim()).filter((part) => part !== '')
  const zh = parts[1] ?? role.title
  return { zh, en: zh }
}

function toneOf(role: CapabilityAgentRoleRow): MonkeySquadMemberTone {
  return role.category === 'fetch' ? 'qing' : 'mo'
}

function isNewsRun(run: MonkeySquadRunRow): boolean {
  return run.analysisKind === 'news' || run.moduleId === 'news-sentiment'
}

/** 绑定到该作者：有派工绑定只认绑定；旧行无绑定（缺席/null）才看事后审计的 authorBotId。 */
function boundTo(run: MonkeySquadRunRow, agentId: string): boolean {
  if (typeof run.assignedAuthorAgentId === 'string' && run.assignedAuthorAgentId !== '') {
    return run.assignedAuthorAgentId === agentId
  }
  return typeof run.authorBotId === 'string' && run.authorBotId === agentId
}

function runTaskOf(
  repository: MonkeySquadStatusRepository | undefined,
  run: MonkeySquadRunRow
): Readonly<{ title?: string; itemId?: string }> {
  let snapshot: MonkeySquadSnapshotRow | undefined
  try {
    if (repository?.getSnapshot !== undefined && run.snapshotId !== undefined) {
      snapshot = repository.getSnapshot(run.snapshotId)
    }
    if (snapshot === undefined && repository?.listSnapshots !== undefined && run.snapshotId !== undefined && run.eventGroupId !== undefined) {
      snapshot = repository.listSnapshots(run.eventGroupId).find((candidate) => candidate.id === run.snapshotId)
    }
  } catch {
    snapshot = undefined
  }
  const itemId = snapshot?.trigger?.itemId ?? run.triggeredItemId
  let title: string | undefined
  if (itemId !== undefined) {
    const label = snapshot?.facts?.find((fact) => fact.factId === `triggered-news:${itemId}`)?.subjectLabel
    if (typeof label === 'string' && label.trim() !== '') title = label.trim()
  }
  return {
    ...(title === undefined ? {} : { title }),
    ...(typeof itemId === 'string' && itemId.trim() !== '' ? { itemId: itemId.trim() } : {})
  }
}

function newsTaskOf(
  repository: MonkeySquadStatusRepository | undefined,
  run: MonkeySquadRunRow,
  status: 'running' | 'queued'
): MonkeySquadTask {
  const details = runTaskOf(repository, run)
  return {
    kind: 'news-analysis' as MonkeySquadTaskKind,
    ...(details.title === undefined ? {} : { title: details.title }),
    ...(details.itemId === undefined ? {} : { itemId: details.itemId }),
    runId: run.id,
    ...(typeof run.startedAt === 'string' && status === 'running' ? { startedAt: run.startedAt } : {}),
    ...(typeof run.queuedAt === 'string' ? { queuedAt: run.queuedAt } : {})
  }
}

export function createMonkeySquadStatusReader(input: MonkeySquadStatusReaderInput = {}): () => MonkeySquadStatusResult {
  const now = input.now ?? (() => new Date().toISOString())
  const roles = input.roles ?? intelligenceAgentRoles
  const taskReader = 'readMainDutyTask' in input ? input.readMainDutyTask : monkeyJuniorTaskOf
  const members = roles
    .filter((role) => role.ownerAgentId === INTELLIGENCE_MONKEY_AGENT_ID)
    .sort((left, right) => Number(left.order) - Number(right.order) || left.agentId.localeCompare(right.agentId))

  return () => {
    const asOf = now()
    let runs: readonly MonkeySquadRunRow[] = []
    let analysisAvailable = false
    if (input.repository?.listRuns !== undefined) {
      try {
        runs = input.repository.listRuns()
        analysisAvailable = true
      } catch {
        analysisAvailable = false
      }
    }
    let taskAvailable = typeof taskReader === 'function'
    const activeTaskByAgent = new Map<string, MonkeyJuniorMainDutyTask>()
    for (const role of members) {
      if (typeof taskReader !== 'function') continue
      try {
        const task = taskReader(role.agentId)
        if (task !== undefined) activeTaskByAgent.set(role.agentId, task)
      } catch {
        taskAvailable = false
      }
    }
    const sources: MonkeySquadStatusSources = {
      analysisRuns: analysisAvailable ? 'available' : 'unavailable',
      taskRegistry: taskAvailable ? 'available' : 'unavailable'
    }

    const squad: MonkeySquadMember[] = members.map((role) => {
      const memberRuns = analysisAvailable
        ? runs.filter((run) => isNewsRun(run) && boundTo(run, role.agentId))
        : []
      const runningRuns = memberRuns
        .filter((run) => run.status === 'running')
        .sort((left, right) => `${right.startedAt ?? ''}`.localeCompare(`${left.startedAt ?? ''}`) || left.id.localeCompare(right.id))
      const queuedRuns = memberRuns
        .filter((run) => run.status === 'queued')
        .sort((left, right) => `${left.queuedAt ?? ''}`.localeCompare(`${right.queuedAt ?? ''}`) || left.id.localeCompare(right.id))
      const activeTask = activeTaskByAgent.get(role.agentId)
      const mainDuty = newsAnalysisAuthorOfAgentId(role.agentId)?.mainDuty ?? 'none'
      const requiresRegistry = mainDuty !== 'none'
      let status: MonkeySquadStatus
      let task: MonkeySquadTask | undefined
      if (runningRuns[0] !== undefined) {
        status = 'running'
        task = newsTaskOf(input.repository, runningRuns[0], 'running')
      } else if (activeTask !== undefined) {
        status = 'running'
        task = {
          kind: activeTask.kind,
          label: activeTask.label,
          startedAt: activeTask.startedAt
        }
      } else if (queuedRuns[0] !== undefined) {
        status = 'queued'
        task = newsTaskOf(input.repository, queuedRuns[0], 'queued')
      } else if (analysisAvailable && (!requiresRegistry || taskAvailable)) {
        status = 'idle'
      } else {
        status = 'unknown'
      }
      const unknownReason = status !== 'unknown'
        ? undefined
        : !analysisAvailable
          ? 'analysis-runs-unavailable' as const
          : requiresRegistry && !taskAvailable
            ? 'task-registry-unavailable' as const
            : 'no-source' as const
      const name = { 'zh-CN': role.zh, 'en-US': role.en }
      const roleName = jobNameOf(role)
      return Object.freeze({
        agentId: role.agentId,
        zodiacKey: role.zodiacKey,
        role: 'deputy' as const,
        ownerAgentId: INTELLIGENCE_MONKEY_AGENT_ID as 'zodiac-monkey',
        name,
        roleTitle: { 'zh-CN': roleName.zh, 'en-US': roleName.en },
        order: role.order,
        tone: toneOf(role),
        status,
        ...(task === undefined ? {} : { task }),
        ...(analysisAvailable ? { queuedCount: queuedRuns.length } : {}),
        ...(unknownReason === undefined ? {} : { unknownReason })
      })
    })

    return Object.freeze({
      state: 'available' as const,
      asOf,
      members: Object.freeze(squad),
      sources
    })
  }
}

/**
 * 青尾/墨尾主职责是否空闲（作者池分派 `mainDutyIdle` 回调）：无 active 主职责任务，且运行装配注入的
 * 主职责 job 探针确认无 queued/running 的 job；探针未接/抛错按不空闲处理（fail-closed）。
 */
let mainDutyBusyProbe: ((agentId: string) => boolean) | undefined

export function setNewsAnalysisMainDutyBusyProbe(probe: ((agentId: string) => boolean) | undefined): void {
  mainDutyBusyProbe = probe
}

export function newsAnalysisMainDutyIdle(agentId: string): boolean {
  try {
    if (monkeyJuniorTaskOf(agentId) !== undefined) return false
    if (mainDutyBusyProbe === undefined) return false
    return mainDutyBusyProbe(agentId) === false
  } catch {
    return false
  }
}
