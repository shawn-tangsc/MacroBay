/**
 * 把常驻兜底监看挂到 `@platform/jobs` 上（用户 2026-12-14）。
 *
 * 装配根只做三件事：注册 handler + 定周期 + 启动先扫一遍（应用重开时把昨天遗留的单接上）。
 * 开关走 `setGroupTaskMonitorJobEnabled`：启用 setSchedule、停用 removeSchedule，不留常驻空转。
 *
 * 为什么需要它：进程内的轮询活在 `runGroupTask` 里，应用一关就再没人看那一单；
 * 这个 job 从库里扫「还在跑」的记录，跨进程重开照样盯得住。
 */
import type { JobRuntime } from '@platform/jobs'
import { registerGroupTaskMonitorJob } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskMonitorJob'

import { createGroupTaskMonitorWorkLogPorts } from './groupTaskMonitorWorkLogPorts'
import type { WorkLogStore } from '../store/workLogStore'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export function wireGroupTaskMonitorJob(input: Readonly<{
  jobRuntime: JobRuntime
  workLog: Pick<WorkLogStore, 'appendWorkLog' | 'list' | 'detail'>
  log?: LogFn
  now?: () => number
}>): void {
  const ports = createGroupTaskMonitorWorkLogPorts({
    workLog: input.workLog,
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.log === undefined ? {} : { log: (event, fields) => input.log?.('info', event, fields) })
  })
  registerGroupTaskMonitorJob(input.jobRuntime, ports)
  // 重开先扫一遍：不等第一次 5 分钟到点，遗留的单当场判一次。
  void input.jobRuntime
    .enqueueDefinition({
      id: 'platform.groupTaskMonitorStartup',
      owner: 'platform',
      handlerId: 'platform.groupTaskMonitor',
      title: { 'zh-CN': '启动时巡检群任务', 'en-US': 'Group task patrol at startup' },
      audience: 'internal',
      trigger: { kind: 'manual' },
      payload: {}
    } as never)
    .catch((error: unknown) => {
      input.log?.('warn', 'group-task-monitor-startup-failed', { message: error instanceof Error ? error.message : String(error) })
    })
}
