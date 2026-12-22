/**
 * 常驻监看接真库的那一段（用户 2026-12-14）：把 `@platform/jobs` 的 job 接到 `agent_hall_work_log` 与宿主房间上。
 *
 * 为什么放在通用层：监看回写就是「把监看结果写成工作记录」的适配，产品只保留启动监看的装配；
 * 它经统一写入口与读口形状操作，不直接认识产品表。
 * 这里只做四件搬运，不做判断（判断在 `dshGroupTaskMonitor` 那个纯函数里）：
 * ```
 * listRunning  从库里取「还在跑」的那一版（按 work_key 折叠，只认 running）
 * readRoom     读宿主 room-progress，取真消息（结构+时刻）与谁在写
 * writeMonitor 把 monitor 合进最新一版 payload 再写一条新 revision（旧版留着，可回查）
 * closeFailed  到兜底上限时写终态 failed，detail 说明为什么
 * ```
 * 三条纪律：
 * 1. **不改业务字段**：写回以最新一版 payload 为底合并，`news`/`steps`/`summary` 原样保留；
 * 2. **读不到 ≠ 断流**：读群失败返回 null，job 那一轮跳过，不改状态、不催、不收口；
 * 3. 这里**不判内容**：正文只取长度与有没有交付标记，写的是什么不看（零处理原则）。
 */
import { groupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import type { HostRoomClient } from '@platform/ai/agent/capabilities/rooms'
import { isRealMessage, textOf } from '@platform/ai/agent/capabilities/groupTask'
import type {
  GroupTaskMonitorJobDeps,
  GroupTaskMonitorJobRecord
} from '@platform/ai/agent/capabilities/groupTask'
import type { GroupTaskMonitor } from '@platform/ai/agent/capabilities/groupTask'

import type { WorkLogListItem } from '../read/workLogShapes'
import type { VersionedStorePort } from '../runtime/versionedAppend'
import { appendVersioned } from '../runtime/versionedAppend'
import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf } from '../contracts/workLog'

/** 一次扫描最多看多少条折叠后的记录（超出按最新优先，够覆盖同时在跑的单）。 */
const SCAN_LIMIT = 100

/**
 * 监看只需要的存储面：与产品 `WorkLogStore` 的结构兼容（list / appendWorkLog / detail），
 * 不依赖产品类型；装配处直接把产品的 store 传进来即可。
 */
export type GroupTaskMonitorWorkLog = VersionedStorePort & Readonly<{
  list: (input?: Readonly<{ limit?: number; reportableOnly?: boolean; includeUnproductive?: boolean }>) => Readonly<{
    items: readonly WorkLogListItem[]
  }>
  detail: (workKey: string) => Readonly<{ items: readonly WorkLogListItem[] }>
}>

type WorkLogWithList = GroupTaskMonitorWorkLog

export type GroupTaskMonitorWorkLogPorts = GroupTaskMonitorJobDeps & Readonly<{
  /** 用例与排障用：这一轮看到的候选（与 listRunning 同一份）。 */
  lastCandidates: () => readonly GroupTaskMonitorJobRecord[]
}>

const roomIdOf = (item: WorkLogListItem): string => {
  const roomId = item.detailRef.roomId
  return typeof roomId === 'string' ? roomId.trim() : ''
}

const groupNameOf = (item: WorkLogListItem): string => {
  const name = item.detailRef.groupName
  return typeof name === 'string' ? name.trim() : ''
}

const monitorOf = (payload: Readonly<Record<string, unknown>> | undefined): GroupTaskMonitor | undefined => {
  const raw = payload?.monitor
  if (typeof raw !== 'object' || raw === null) return undefined
  const block = raw as Record<string, unknown>
  const state = block.state
  if (state !== 'active' && state !== 'stalled' && state !== 'settled') return undefined
  const text = (key: string): string => (typeof block[key] === 'string' ? String(block[key]) : '')
  const count = typeof block.escalationCount === 'number' && Number.isFinite(block.escalationCount) ? block.escalationCount : 0
  return {
    state,
    reason: text('reason'),
    lastProgressAt: text('lastProgressAt'),
    lastCheckedAt: text('lastCheckedAt'),
    lastSpeaker: text('lastSpeaker'),
    escalationCount: count,
    lastEscalatedAt: text('lastEscalatedAt') === '' ? null : text('lastEscalatedAt')
  }
}

export function createGroupTaskMonitorWorkLogPorts(input: Readonly<{
  workLog: WorkLogWithList
  /** 房间客户端：默认取平台注册的那一份（产品侧不自己造宿主调用）。 */
  rooms?: () => HostRoomClient | undefined
  now?: () => number
  log?: (event: string, fields?: Record<string, unknown>) => void
  stallMs?: number
  hardLimitMs?: number
}>): GroupTaskMonitorWorkLogPorts {
  const now = input.now ?? (() => Date.now())
  const roomsOf = input.rooms ?? groupTaskRooms
  /** 这一轮 listRunning 看到的候选：写回时按 workKey 取那一版（不重读库、不猜）。 */
  let candidates = new Map<string, { record: GroupTaskMonitorJobRecord; item: WorkLogListItem }>()
  /** 宿主 id → 显示名：升级句里不出现内部 id（读不到就跳过，不编名字）。 */
  let namesById = new Map<string, string>()

  const refreshNames = async (rooms: HostRoomClient): Promise<void> => {
    if (namesById.size > 0) return
    const state = await rooms.readState()
    if (!state.ok) return
    const bots = (state.value as { bots?: unknown } | null)?.bots
    if (!Array.isArray(bots)) return
    const next = new Map<string, string>()
    for (const entry of bots) {
      const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
      const id = typeof record.id === 'string' ? record.id.trim() : ''
      const name = typeof record.name === 'string' ? record.name.trim() : ''
      if (id !== '' && name !== '') next.set(id, name)
    }
    namesById = next
  }

  const listRunning = (): readonly GroupTaskMonitorJobRecord[] => {
    const page = input.workLog.list({ limit: SCAN_LIMIT, reportableOnly: false, includeUnproductive: true })
    const next = new Map<string, { record: GroupTaskMonitorJobRecord; item: WorkLogListItem }>()
    for (const item of page.items) {
      if (item.status !== 'running') continue
      const roomId = roomIdOf(item)
      // 没有 roomId 就盯不了（升级要往群里发）：留着不动，等它在跑的那条自己收口。
      if (roomId === '') {
        input.log?.('group-task-monitor-no-room', { workKey: item.workKey })
        continue
      }
      const record: GroupTaskMonitorJobRecord = {
        workKey: item.workKey,
        roomId,
        roomName: groupNameOf(item),
        // 没有 monitor 时用它当「最后一次进展」：库里的真实写入时刻，不是扫到的此刻。
        latestRevisionAt: item.occurredAt,
        summary: typeof item.payload?.summary === 'string' ? String(item.payload.summary) : '',
        ...(monitorOf(item.payload) === undefined ? {} : { monitor: monitorOf(item.payload)! })
      }
      next.set(item.workKey, { record, item })
    }
    candidates = next
    return [...next.values()].map((entry) => entry.record)
  }

  const readRoom: GroupTaskMonitorJobDeps['readRoom'] = async (roomId) => {
    const rooms = roomsOf()
    if (rooms === undefined) {
      input.log?.('group-task-monitor-unavailable', { roomId, reason: 'rooms-client-missing' })
      return null
    }
    await refreshNames(rooms)
    const progress = await rooms.progress(roomId)
    if (!progress.ok) {
      input.log?.('group-task-monitor-unavailable', { roomId, reason: progress.reason })
      return null
    }
    const nameOf = (raw: string): string => {
      const text = raw.trim()
      if (text === '') return ''
      return namesById.get(text) ?? text
    }
    const messages: { at: string; speaker: string; textLength: number; deliveryMarked: boolean }[] = []
    let statusRows = 0
    for (const entry of progress.value) {
      for (const row of entry.replies) {
        if (!isRealMessage(row)) { statusRows += 1; continue }
        const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
        const speaker = nameOf(typeof record.name === 'string' ? record.name : '')
        if (speaker === '') continue
        const at = typeof record.time === 'string' && record.time.trim() !== '' ? record.time : new Date(now()).toISOString()
        messages.push({
          at,
          speaker,
          // 只取长度：写的是什么不看（零处理原则）。群侧的交付标记这里拿不到，靠长度判。
          textLength: textOf(row).trim().length,
          deliveryMarked: false
        })
      }
    }
    const speaking = progress.value.flatMap((entry) => entry.speaking ?? []).map(nameOf).filter((name) => name !== '')
    return { messages, speaking, statusRows }
  }

  /** 写回一条（以最新那一版 payload 为底合并，业务字段原样）：monitor 更新与终态收口共用。 */
  const writeBack = (recordItem: WorkLogListItem, monitor: GroupTaskMonitor, status: 'running' | 'failed', detail?: string): void => {
    const base = recordItem.payload ?? {}
    const at = new Date(now()).toISOString()
    // 只写回 AI 动作那一类（生成帖子线就是这一类）；别的类型不硬套状态枚举，记一行日志跳过。
    if (recordItem.eventKind !== 'work' && recordItem.eventKind !== 'ai-action') {
      input.log?.('group-task-monitor-write-skipped', { workKey: recordItem.workKey, eventKind: recordItem.eventKind })
      return
    }
    try {
      /**
       * 版本号以库为准（2026-12-15 真机：监看回写与运行时/workflow 三路各算各的，撞 revision 后一路丢）；
       * payload 也以**写这一刻**库里的最新一版为底（扫到的那份 payload 可能是几百毫秒前的，
       * 用它重拼会把改版写者的 `reviseChannel` 冲掉）。`base` 只在读不到 detail 时兜底。
       */
      const written = appendVersioned(input.workLog, {
        workKey: recordItem.workKey,
        revision: recordItem.revision + 1,
        actorKey: recordItem.actorKey,
        eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
        status: unifiedWriteStatusOf(status),
        occurredAt: recordItem.occurredAt,
        recordedAt: at,
        titleKey: recordItem.titleKey,
        // 写回沿用原有标题参数：值域只许标量（与合同的 titleParams 同形），读侧给的就是这种。
        titleParams: recordItem.titleParams as Readonly<Record<string, string | number | boolean | null>>,
        detailRef: { ...recordItem.detailRef }
      }, (latest) => ({
        ...(latest ?? base),
        monitor,
        ...(detail === undefined ? {} : { detail })
      }), { fallbackRevision: recordItem.revision + 1 })
      if (written === undefined) input.log?.('group-task-monitor-write-skipped-duplicate', { workKey: recordItem.workKey })
    } catch (error) {
      input.log?.('group-task-monitor-write-failed', {
        workKey: recordItem.workKey,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return Object.freeze({
    listRunning,
    readRoom,
    /**
     * job 的 deps 里也要有 `log`（2026-12-14 真机）：这里漏了它，`group-task-escalated`
     * 与 `group-task-monitor-swept` 一行都没落盘，升级失败的原因全丢了。
     */
    ...(input.log === undefined ? {} : { log: input.log }),
    postMessage: async ({ roomId, text }) => {
      const rooms = roomsOf()
      if (rooms === undefined) return { ok: false, reason: 'rooms-client-missing' }
      const posted = await rooms.postMessage({ sessionId: roomId, text })
      return posted.ok ? { ok: true } : { ok: false, reason: posted.reason }
    },
    writeMonitor: ({ record, monitor }) => {
      const entry = candidates.get(record.workKey)
      if (entry === undefined) {
        input.log?.('group-task-monitor-write-unknown', { workKey: record.workKey })
        return
      }
      writeBack(entry.item, monitor, 'running')
    },
    closeFailed: ({ record, monitor, detail }) => {
      const entry = candidates.get(record.workKey)
      if (entry === undefined) {
        input.log?.('group-task-monitor-write-unknown', { workKey: record.workKey })
        return
      }
      writeBack(entry.item, monitor, 'failed', detail)
    },
    lastCandidates: () => [...candidates.values()].map((entry) => entry.record),
    ...(input.stallMs === undefined ? {} : { stallMs: input.stallMs }),
    ...(input.hardLimitMs === undefined ? {} : { hardLimitMs: input.hardLimitMs }),
    now
  })
}
