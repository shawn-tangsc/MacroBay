import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { createAgentChangeLog, type AgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'
import { runAuditedWrite } from '@platform/ai/product-tools/writeAudit'

import {
  CALENDAR_BROADCAST_RETRY_IPC_METHODS,
  CALENDAR_REMINDER_IPC_METHODS
} from '../contracts/eventWatchIpcMethodContracts'
import type { CalendarEventReminderWiring } from '../macro-calendar/registerCalendarEventReminder'
import type { MacroCalendarScheduleJobRuntime } from '../macro-calendar/macroCalendarScheduleJobRuntime'
import type { CalendarBroadcastRetryResult, CalendarBroadcastRetryTarget } from '../macro-calendar/calendarBroadcastRetry'
import { runCalendarInterpretationReleaseNow } from '../macro-calendar/interpretation/calendarInterpretationReleaseBridge'
import { registerOxCalendarTaskIpc } from './oxCalendarTaskIpc'
import { setCalendarToolDeps } from '../tools/calendarToolHandlers'
import type { MacroCalendarWriteOps } from '../tools/calendarWriteHandlers'
import {
  readCalendarProviderSnapshot,
  readCalendarReleaseTimeSnapshot,
  readCalendarRevisionSnapshot
} from '../tools/calendarWriteState'
import { searchReleaseValueDepsOfPorts, setSearchReleaseValueToolDeps } from '../tools/searchReleaseValueToolHandler'
import { eventWatchReadPorts } from '../public-query/eventWatchReadPorts'

/**
 * event-watch 声明的 IPC（提醒设置、任务手动入口、播报重试）在能力侧的自注册。
 *
 * 统一 `CapabilityRuntimePorts` 路径由 `configureEventWatchRuntime` 调；产品旧路径由
 * `bootstrap.ts` 在 `wireCalendarReadings` 之后调一次并绑运行时依赖。运行时依赖晚绑，
 * IPC 句柄注册后调用时才读它们。
 */
export type EventWatchIpcDeps = Readonly<{
  calendarReminder?: Pick<CalendarEventReminderWiring, 'readWithStatus' | 'writeWithStatus' | 'applySchedule' | 'runNow'>
  oxCalendarJobs?: Pick<MacroCalendarScheduleJobRuntime, 'runWebEvidenceNow' | 'runReleaseValueBackfillNow'> & Readonly<{
    log?: (level: 'info' | 'warn', event: string, fields: Record<string, unknown>) => void
  }>
  retryCalendarBroadcast?: (target: CalendarBroadcastRetryTarget) => Promise<CalendarBroadcastRetryResult>
}>

export type EventWatchIpcPorts = EventWatchIpcDeps & Readonly<{
  productId: string
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  dataDir?: CapabilityRuntimePorts['dataDir']
  getAppLanguage?: CapabilityRuntimePorts['getAppLanguage']
  webSearch?: CapabilityRuntimePorts['webSearch']
  /** 日历写动作端口（产品装配在日历后端建好后经 configure 入口给一次）。 */
  macroCalendarOps?: MacroCalendarWriteOps
  /** 测试注入的审计日志句柄；缺省按 dataDir 懒建同一份 sqlite。 */
  changeLog?: () => AgentChangeLog
}>

let boundDeps: EventWatchIpcDeps = {}
const registeredRegistrars = new WeakSet<object>()

export function setEventWatchIpcDeps(deps: EventWatchIpcDeps | undefined): void {
  boundDeps = deps ?? {}
}

/** 重发目标只有两个字段：发布时刻（规范 ISO）与哪一路（手动/自动）。缺一个就整条拒绝。 */
function retryTargetOf(payload: unknown): CalendarBroadcastRetryTarget | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  const raw = payload as Record<string, unknown>
  const scheduledAt = raw.scheduledAt
  const triggerMode = raw.triggerMode
  if (typeof scheduledAt !== 'string' || !Number.isFinite(Date.parse(scheduledAt))) return undefined
  if (triggerMode !== 'manual' && triggerMode !== 'auto') return undefined
  return Object.freeze({ scheduledAt, triggerMode })
}

export function configureEventWatchIpc(ports: EventWatchIpcPorts): void {
  if (ports.webSearch !== undefined || ports.dataDir !== undefined) {
    setSearchReleaseValueToolDeps(searchReleaseValueDepsOfPorts({
      ...(ports.webSearch === undefined ? {} : { webSearch: ports.webSearch }),
      ...(ports.dataDir === undefined ? {} : { dataDir: ports.dataDir })
    }))
  }
  if (ports.macroCalendarOps !== undefined && ports.dataDir !== undefined && ports.getAppLanguage !== undefined) {
    const ops = ports.macroCalendarOps
    const dataDir = ports.dataDir
    let changeLog: AgentChangeLog | undefined
    const openChangeLog = () => {
      changeLog ??= ports.changeLog?.() ?? createAgentChangeLog(join(dataDir, 'agent-change-log.sqlite'), {
        tableName: 'intelligence_agent_change_log'
      })
      return changeLog
    }
    setCalendarToolDeps({
      read: {
        getAppLanguage: ports.getAppLanguage,
        macroCalendarOps: ops,
        intelligenceModule: {
          publicQueryService: {
            queryMacroEconomicCalendarMonth: (input) => eventWatchReadPorts.queryMacroEconomicCalendarMonth(input),
            queryMarketCalendarMonth: (input) => eventWatchReadPorts.queryMarketCalendarMonth(input)
          }
        }
      },
      write: {
        macroCalendarOps: ops,
        runAuditedWrite: (call) => runAuditedWrite({ ...call, deps: { openChangeLog } }),
        readProviderSnapshot: (providerId) => readCalendarProviderSnapshot(ops, providerId),
        readReleaseTimeSnapshot: (eventKey) => readCalendarReleaseTimeSnapshot(ops, eventKey),
        readRevisionSnapshot: () => readCalendarRevisionSnapshot(ops)
      }
    })
  }
  if (ports.calendarReminder !== undefined || ports.oxCalendarJobs !== undefined || ports.retryCalendarBroadcast !== undefined) {
    setEventWatchIpcDeps({
      ...(ports.calendarReminder === undefined ? {} : { calendarReminder: ports.calendarReminder }),
      ...(ports.oxCalendarJobs === undefined ? {} : { oxCalendarJobs: ports.oxCalendarJobs }),
      ...(ports.retryCalendarBroadcast === undefined ? {} : { retryCalendarBroadcast: ports.retryCalendarBroadcast })
    })
  }
  const register = ports.ipc?.register
  if (register === undefined || registeredRegistrars.has(register)) return
  registeredRegistrars.add(register)
  registerEventWatchIpc(ports.productId, register)
}

function registerEventWatchIpc(
  productId: string,
  register: NonNullable<EventWatchIpcPorts['ipc']>['register']
): void {
  register(productId, CALENDAR_REMINDER_IPC_METHODS.read, async () => {
    const reminder = boundDeps.calendarReminder
    if (reminder === undefined) throw new Error('calendar-reminder-settings-unreadable')
    const result = reminder.readWithStatus()
    if (result.state === 'unreadable') throw new Error('calendar-reminder-settings-unreadable')
    return result.settings
  })
  register(productId, CALENDAR_REMINDER_IPC_METHODS.write, async (payload) => {
    const reminder = boundDeps.calendarReminder
    if (reminder === undefined) throw new Error('calendar-reminder-settings-unreadable')
    const patch = (payload ?? {}) as Readonly<Record<string, unknown>>
    const result = reminder.writeWithStatus(patch as never)
    // 写设置的人就是让排程生效的人：不留「设置开了、作业没排上」的中间态。
    if (result.state === 'saved') reminder.applySchedule(result.settings.enabled === true)
    else if (result.reason === 'write-failed') reminder.applySchedule(result.settings.enabled === true)
    return result
  })
  registerOxCalendarTaskIpc(register, {
    broadcast: async () => {
      const reminder = boundDeps.calendarReminder
      if (reminder === undefined) throw new Error('ox-calendar-task-unconfigured')
      return (await reminder.runNow()).submitted.length
    },
    preReleaseBackfill: async () => {
      const jobs = boundDeps.oxCalendarJobs
      if (jobs === undefined) throw new Error('ox-calendar-task-unconfigured')
      return (await jobs.runWebEvidenceNow()).dispatched
    },
    postReleaseValues: async () => {
      const jobs = boundDeps.oxCalendarJobs
      if (jobs === undefined) throw new Error('ox-calendar-task-unconfigured')
      return (await jobs.runReleaseValueBackfillNow())?.filled ?? 0
    },
    interpretation: async () => {
      const report = await runCalendarInterpretationReleaseNow() as { generated?: unknown } | undefined
      return typeof report?.generated === 'number' ? report.generated : 0
    }
  }, (level, event, fields) => boundDeps.oxCalendarJobs?.log?.(level, event, fields))
  register(productId, CALENDAR_BROADCAST_RETRY_IPC_METHODS.retryCalendarBroadcast, async (payload) => {
    const retry = boundDeps.retryCalendarBroadcast
    if (retry === undefined) return { state: 'unavailable', reasonCode: 'host-hook-missing' }
    const target = retryTargetOf(payload)
    if (target === undefined) return { state: 'unavailable', reasonCode: 'request-invalid' }
    try {
      return await retry(target)
    } catch {
      return { state: 'unavailable', reasonCode: 'submit-error' }
    }
  })
}
