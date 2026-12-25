/**
 * 殿的平台 IPC（B1）：通道、handler 都归平台，不再走产品 IPC 入口；
 * 读口与投影由装配期注册的端口给（`registerAgentHallReadPorts` / `registerAgentRoster` /
 * `registerHallRecordVerdictPort` / `registerAgentHallDutyPort`），这里只转发、不猜库。
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'

import type { DshDailyUsageResponse } from '../../../ai/agent/contracts/dshDailyUsage'
import { readDshDailyUsage } from '../../../ai/agent/frameworks/dsh/dshDailyUsage'
import { buildAgentHallProjection } from '../../../agent-hall/contracts/projection'
import { currentAgentHallReadPorts } from '../../../agent-hall/contracts/readPorts'
import { currentHallRecordVerdictPort } from '../../../agent-hall/contracts/verdict'
import { parseAgentHallListInput } from '../../../agent-hall/read/workLogListRequest'
import { applyHallVerdictsOnDetail, applyHallVerdictsOnPage } from '../../../agent-hall/read/workLogVerdict'
import { parseHallStreamQuery, readHallStreamPage } from '../../../agent-hall/runtime/hallStreamLog'
import {
  currentAgentHallCopyPort,
  parseAgentHallCopyInput,
  resolveAgentHallCopy
} from '../../../agent-hall/contracts/copy'
import { IpcChannels } from '../../ipc/channels'

const UNCONFIGURED = Object.freeze({ state: 'unavailable' as const, reasonCode: 'agent-hall-read-unconfigured' })
const UNREADABLE = Object.freeze({ state: 'unavailable' as const, reasonCode: 'agent-hall-unreadable' })

export type AgentHallIpcDeps = Readonly<{
  /** 用例接缝：不传就走真实 DSH 全天用量读口（worker + 500ms 超时）。 */
  dshDailyUsage?: (payload: unknown) => Promise<DshDailyUsageResponse>
}>

export function registerAgentHallIpc(ipc: IpcMain, deps: AgentHallIpcDeps = {}): void {
  const dshDailyUsage = deps.dshDailyUsage ?? ((payload: unknown) => readDshDailyUsage(payload))
  ipc.handle(IpcChannels.agentHallProjection, () => ({ state: 'available', projection: buildAgentHallProjection() }))

  ipc.handle(IpcChannels.agentHallList, (_event: IpcMainInvokeEvent, payload: unknown) => {
    const parsed = parseAgentHallListInput(payload)
    if (parsed.state === 'conflict') return { state: 'rejected', reasonCode: 'cursor-conflict' }
    if (parsed.state === 'invalid') return { state: 'rejected', reasonCode: 'request-invalid' }
    const ports = currentAgentHallReadPorts()
    if (ports === undefined) return UNCONFIGURED
    try {
      const page = ports.list(parsed.input)
      return { state: 'available', page: applyHallVerdictsOnPage(page, currentHallRecordVerdictPort()) }
    } catch {
      return UNREADABLE
    }
  })

  ipc.handle(IpcChannels.agentHallDetail, (_event: IpcMainInvokeEvent, payload: unknown) => {
    const workKey = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>).workKey : undefined
    if (typeof workKey !== 'string' || workKey === '') return { state: 'rejected', reasonCode: 'request-invalid' }
    const ports = currentAgentHallReadPorts()
    if (ports === undefined) return UNCONFIGURED
    try {
      const detail = ports.detail(workKey)
      return { state: 'available', detail: applyHallVerdictsOnDetail(detail, currentHallRecordVerdictPort()) }
    } catch {
      return UNREADABLE
    }
  })

  ipc.handle(IpcChannels.agentHallStatusSummary, () => {
    const ports = currentAgentHallReadPorts()
    if (ports === undefined) return UNCONFIGURED
    try {
      return { state: 'available', actors: ports.statusSummary() }
    } catch {
      return UNREADABLE
    }
  })

  ipc.handle(IpcChannels.agentHallActivity, () => {
    const ports = currentAgentHallReadPorts()
    if (ports === undefined) return UNCONFIGURED
    try {
      const snapshot = ports.activity()
      if (snapshot === undefined) return { state: 'unavailable', reasonCode: 'activity-unavailable' }
      return { state: 'available', snapshot }
    } catch {
      return { state: 'unavailable', reasonCode: 'activity-unavailable' }
    }
  })

  ipc.handle(IpcChannels.agentHallCompleteness, (_event: IpcMainInvokeEvent, payload: unknown) => {
    const cutoff = typeof (payload as { cutoff?: unknown } | null)?.cutoff === 'string'
      ? String((payload as { cutoff: string }).cutoff)
      : undefined
    const ports = currentAgentHallReadPorts()
    if (ports === undefined) return UNCONFIGURED
    try {
      return { state: 'available', report: ports.completeness(cutoff === undefined ? {} : { cutoff }) }
    } catch {
      return UNREADABLE
    }
  })

  // zsh 流水：24h 落盘日志分页读口（初始最近 100 条，beforeSeq 向前翻、afterSeq 取增量）。
  // 读失败返回 unavailable（与「确实为空」分开），不猜库。
  ipc.handle(IpcChannels.agentHallStream, (_event: IpcMainInvokeEvent, payload: unknown) => {
    const query = parseHallStreamQuery(payload)
    if (query === null) return { state: 'rejected', reasonCode: 'request-invalid' }
    try {
      return { state: 'available', ...readHallStreamPage(query) }
    } catch {
      return { state: 'unavailable', reasonCode: 'agent-hall-stream-unreadable' }
    }
  })

  // 产品文案批量解析（§11.1.2 ⑦）：端口由产品装配期注册；解不出回 null，不印键名。
  ipc.handle(IpcChannels.agentHallCopy, (_event: IpcMainInvokeEvent, payload: unknown) => {
    const parsed = parseAgentHallCopyInput(payload)
    if (parsed === undefined) return { state: 'rejected', reasonCode: 'request-invalid' }
    if (currentAgentHallCopyPort() === undefined) return { state: 'unavailable', reasonCode: 'agent-hall-copy-unconfigured' }
    try {
      return { state: 'available', texts: resolveAgentHallCopy(parsed.language, parsed.requests) }
    } catch {
      return { state: 'unavailable', reasonCode: 'agent-hall-copy-unreadable' }
    }
  })

  // 首页日期标题的 DSH 全天总用量：校验/读取/worker 超时都在 dshDailyUsage 里，这里只转发。
  ipc.handle(IpcChannels.agentHallDshDailyUsage, async (_event: IpcMainInvokeEvent, payload: unknown) => {
    try {
      return await dshDailyUsage(payload)
    } catch {
      return { state: 'unavailable', reasonCode: 'usage-query-failed' }
    }
  })
}
