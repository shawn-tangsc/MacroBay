/**
 * 兜底监看的**常驻**那一半（用户 2026-12-14：「适不适合常驻？然后记录状态？」）。
 *
 * 为什么必须常驻而不是只在运行时的循环里：循环活在进程里，应用一重开、进程一挂，
 * 就再没有人在看那一单——今天 15:41 那单就是这么被拖了 49 分钟（`nudges` 恒 0、没人升级）。
 * 项目规矩：自动工作一律挂 `@platform/jobs`，不自造定时器。
 *
 * 分工：
 * ```
 * 运行时（runGroupTask）  单子在跑的那段时间里，每轮顺手更新 monitor；
 * 这个 job                每 5 分钟扫一遍**还在 running 的单**（跨进程重开也扫得到），
 *                         到阈值就进群唤醒主理人，到兜底上限才收口失败。
 * ```
 * 去重靠落库的 `payload.monitor`：`escalationCount` / `lastEscalatedAt` 在两处共用同一套规则，
 * 同一单同一时间窗内只会升一次；重开后既不会重复催，也不会忘。
 *
 * 边界：只判事实（记录最新进展时刻、群里真消息、谁在写、有没有终态），不做任何内容判断；
 * 不改业务 payload 的其它字段，只更新 `monitor` 与那一版的摘要。
 */
import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import {
  escalationDecisionOf,
  escalationMessageOf,
  judgeGroupTaskMonitor,
  monitorBlockOf,
  type GroupTaskMonitor,
  type GroupTaskMonitorMessage
} from './bypassEmbedGroupTaskMonitor'

export const groupTaskMonitorJobId = 'platform.groupTaskMonitor'
/** 扫描周期：5 分钟（用户 2026-12-14：可配，默认 5 分钟）。 */
export const GROUP_TASK_MONITOR_SCAN_INTERVAL_MS = 5 * 60_000
export const GROUP_TASK_MONITOR_STALL_MS = 10 * 60_000
export const GROUP_TASK_MONITOR_HARD_LIMIT_MS = 60 * 60_000

/** 一条「还在跑」的记录（job 只看它，不认识业务字段）。 */
export type GroupTaskMonitorJobRecord = Readonly<{
  workKey: string
  roomId: string
  roomName: string
  /** 记录里存着的那份监看块（没有就是第一次扫到）。 */
  monitor?: GroupTaskMonitor
  /**
   * 这一版记录写下的时刻（库里的真实时刻）：没有 monitor 时用它当「最后一次进展」。
   * 不给就退回 now()——那会让刚扫到的单永远显得「刚有进展」，永远升级不了。
   */
  latestRevisionAt?: string
  /** 这一版记录的摘要：job 更新 monitor 时原样沿用，不另造话术。 */
  summary: string
}>

export type GroupTaskMonitorJobDeps = Readonly<{
  /** 还在跑的单（跨进程重开也能拿到：从库里读，不从内存读）。 */
  listRunning: () => readonly GroupTaskMonitorJobRecord[]
  /** 读群：真消息（结构 + 时刻，不读内容）+ 谁正在写。读不到返回 null＝这一轮跳过。 */
  readRoom: (roomId: string) => Promise<Readonly<{
    messages: readonly GroupTaskMonitorMessage[]
    speaking: readonly string[]
    statusRows: number
  }> | null>
  /** 往群里发升级消息（进群唤醒主理人）。 */
  postMessage: (input: Readonly<{ roomId: string; text: string }>) => Promise<Readonly<{ ok: boolean; reason?: string }>>
  /** 把更新后的 monitor 写回那一版记录（payload.monitor 更新，业务字段不动）。 */
  writeMonitor: (input: Readonly<{ record: GroupTaskMonitorJobRecord; monitor: GroupTaskMonitor }>) => void
  /** 到兜底上限收口失败：写终态并写清原因。 */
  closeFailed: (input: Readonly<{ record: GroupTaskMonitorJobRecord; monitor: GroupTaskMonitor; detail: string }>) => void
  now?: () => number
  log?: (event: string, fields?: Record<string, unknown>) => void
  stallMs?: number
  hardLimitMs?: number
}>

const minutesOf = (ms: number): number => Math.max(1, Math.round(ms / 60_000))

export type GroupTaskMonitorSweepResult = Readonly<{
  /** 本轮扫到几单。 */
  scanned: number
  /** 升级了几单。 */
  escalated: number
  /** 读不到群、跳过的几单（不改状态、不催、不收口）。 */
  skipped: number
  /** 到兜底上限收口的几单。 */
  closed: number
}>

/**
 * 扫一轮（纯逻辑，端口注入；用例直接喂夹具，不需要真 job 运行时）。
 *
 * 三条纪律（都踩过坑）：
 * 1. 读不到群 = 「拿不到」，不是「断流」：这一单跳过，不改状态、不催、不收口；
 * 2. 升级与收口都只在**事实**成立时发生，且都受落库计数去重；
 * 3. 收口只在兜底上限，detail 写「多久没进展 + 最后一句是谁」。
 */
export async function sweepGroupTaskMonitor(deps: GroupTaskMonitorJobDeps): Promise<GroupTaskMonitorSweepResult> {
  const now = deps.now ?? (() => Date.now())
  const stallMs = deps.stallMs ?? GROUP_TASK_MONITOR_STALL_MS
  const hardLimitMs = deps.hardLimitMs ?? GROUP_TASK_MONITOR_HARD_LIMIT_MS
  let escalated = 0
  let skipped = 0
  let closed = 0
  const records = deps.listRunning()
  for (const record of records) {
    const room = await deps.readRoom(record.roomId)
    if (room === null) {
      skipped += 1
      deps.log?.('group-task-monitor-unavailable', { workKey: record.workKey, roomId: record.roomId })
      continue
    }
    const lastProgressAt = record.monitor?.lastProgressAt ?? record.latestRevisionAt ?? new Date(now()).toISOString()
    const judgement = judgeGroupTaskMonitor({
      record: { status: 'running', latestRevisionAt: lastProgressAt },
      messages: room.messages,
      statusRows: room.statusRows,
      speaking: room.speaking,
      now: now(),
      stallMs
    })
    const lastSpeaker = room.messages.at(-1)?.speaker ?? record.monitor?.lastSpeaker ?? ''
    const monitor = monitorBlockOf({
      judgement,
      ...(record.monitor === undefined ? {} : { previous: record.monitor }),
      now: now(),
      lastSpeaker
    })
    // 兜底上限：只在这里收口；detail 写「多久没进展 + 最后一句是谁」。
    const silentMs = now() - Date.parse(lastProgressAt)
    if (Number.isNaN(silentMs) === false && silentMs >= hardLimitMs) {
      const detail = `${String(minutesOf(silentMs))} 分钟没有新进展，到了兜底上限 ${String(minutesOf(hardLimitMs))} 分钟（最后一句是 ${lastSpeaker.trim() === '' ? '还没人说过话' : lastSpeaker}）`
      deps.closeFailed({ record, monitor: Object.freeze({ ...monitor, state: 'settled' }), detail })
      deps.log?.('group-task-monitor-closed', { workKey: record.workKey, minutes: minutesOf(silentMs) })
      closed += 1
      continue
    }
    const decision = escalationDecisionOf({
      judgement, escalationCount: monitor.escalationCount, lastEscalatedAt: monitor.lastEscalatedAt, now: now()
    })
    if (!decision.escalate) {
      deps.writeMonitor({ record, monitor })
      deps.log?.('group-task-monitor-swept', { workKey: record.workKey, state: monitor.state, reason: decision.reason })
      continue
    }
    const text = escalationMessageOf({ roomName: record.roomName, lastSpeaker, minutes: minutesOf(silentMs) })
    const posted = await deps.postMessage({ roomId: record.roomId, text })
    /**
     * **只有真的发出去才算升级**（2026-12-14 真机）：20:21 那单 `escalationCount=3`，
     * 但群里 0 条升级消息——失败也照样 +1，账面写着「已升级」，实际什么都没发生。
     * 失败不 +1，把原因写进 `monitor.lastEscalationError`，下一轮再试。
     */
    if (!posted.ok) {
      const failedMonitor: GroupTaskMonitor = Object.freeze({
        ...monitor,
        lastEscalationError: posted.reason ?? 'escalation-post-failed'
      })
      deps.writeMonitor({ record, monitor: failedMonitor })
      deps.log?.('group-task-escalated', {
        workKey: record.workKey, source: 'job', count: monitor.escalationCount,
        ok: false, reason: posted.reason ?? 'escalation-post-failed'
      })
      continue
    }
    const escalatedMonitor: GroupTaskMonitor = Object.freeze({
      ...monitor,
      escalationCount: monitor.escalationCount + 1,
      lastEscalatedAt: new Date(now()).toISOString(),
      lastEscalationError: null
    })
    deps.writeMonitor({ record, monitor: escalatedMonitor })
    deps.log?.('group-task-escalated', {
      workKey: record.workKey, source: 'job', count: escalatedMonitor.escalationCount, ok: true
    })
    escalated += 1
  }
  return Object.freeze({ scanned: records.length, escalated, skipped, closed })
}

/** 任务定义：内部维护，不是读者可配的资源（`audience: 'internal'`）。 */
export function groupTaskMonitorJobDefinition(
  input: Readonly<{ intervalMs?: number }> = {}
): ScheduledJobDefinition {
  return {
    id: groupTaskMonitorJobId,
    owner: 'platform',
    handlerId: groupTaskMonitorJobId,
    title: { 'zh-CN': '巡检群任务是否停住', 'en-US': 'Group task stall patrol' },
    audience: 'internal',
    trigger: { kind: 'interval', intervalMs: input.intervalMs ?? GROUP_TASK_MONITOR_SCAN_INTERVAL_MS, anchor: 'lastComplete' },
    payload: {}
  }
}

/**
 * 挂上（启用）与摘下（停用）。跟模块启用状态走：启用即 setSchedule，停用即 removeSchedule，
 * 不留常驻空转（用户 2026-12-14）。
 */
export function registerGroupTaskMonitorJob(jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule'>, deps: GroupTaskMonitorJobDeps): void {
  jobRuntime.registerHandler(groupTaskMonitorJobId, async (_payload, context) => {
    const result = await sweepGroupTaskMonitor(deps)
    await context.log({
      level: 'info',
      message: `Group task monitor: scanned ${String(result.scanned)}, escalated ${String(result.escalated)}, skipped ${String(result.skipped)}, closed ${String(result.closed)}.`
    })
  })
  jobRuntime.setSchedule(groupTaskMonitorJobDefinition())
}

export function setGroupTaskMonitorJobEnabled(jobRuntime: Pick<JobRuntime, 'setSchedule' | 'removeSchedule'>, enabled: boolean): void {
  if (enabled) jobRuntime.setSchedule(groupTaskMonitorJobDefinition())
  else jobRuntime.removeSchedule(groupTaskMonitorJobId)
}
