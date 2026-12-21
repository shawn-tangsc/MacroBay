import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { JobRuntime } from '@platform/jobs'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import { postNewsReadPort as legacyPostNewsReadPort } from '@capabilities/intelligence'
import type { PostNewsReadPort } from '../contracts/newsPort'
import { registerPostRunSourceIpc } from '../ipc/postRunSourceIpc'
import { wirePostGenerationStack } from './wirePostGenerationStack'
import { wirePostAskBotWorkflow } from './wirePostAskBotWorkflow'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void

/** we-media 用到的 WorkLog 端口（形状取自平台 `WorkLogStoreCore`，不是产品类型）。 */
type WeMediaWorkLogPort = Pick<WorkLogStoreCore, 'appendWorkLog' | 'detail' | 'list' | 'statusSummary'>

/**
 * 产品 bootstrap 的过渡端口形状（2026-12-21 平台统一 `CapabilityRuntimePorts` 落地前的调用方）。
 *
 * 只是兼容期；平台装配切到统一端口后删除本形状与下面的重载，只保留 `configureWeMediaRuntime(CapabilityRuntimePorts)`。
 */
export type WeMediaLegacyRuntimePorts = Readonly<{
  productId: string
  workLog: WeMediaWorkLogPort
  dataDir: string
  jobRuntime: JobRuntime
  log?: LogFn
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
  registerIpc?: ProductIpcRegistrar
}>

type ConfiguredWeMediaRuntime = Readonly<{
  productId: string
  workLog: WeMediaWorkLogPort
  dataDir: string
  jobRuntime: JobRuntime
  log?: LogFn
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
  registerIpc?: ProductIpcRegistrar
  /** 新闻读口：统一端口经 `ports.readPorts.get('intelligence')?.postNewsReadPort` 取。 */
  newsReadPort?: PostNewsReadPort
}>

let configuredRuntime: ConfiguredWeMediaRuntime | undefined

/** 平台统一端口直接提供工作记录存储。 */
function workLogOf(ports: CapabilityRuntimePorts): WeMediaWorkLogPort | undefined {
  return ports.workLog
}

function applyRuntime(ports: ConfiguredWeMediaRuntime | undefined): void {
  configuredRuntime = ports
  if (ports === undefined) return
  const withLog = ports.log === undefined ? {} : { log: ports.log }
  wirePostGenerationStack({ workLog: ports.workLog, jobRuntime: ports.jobRuntime, ...withLog })
  wirePostAskBotWorkflow({
    workLog: ports.workLog,
    dataDir: ports.dataDir,
    ...withLog,
    ...(ports.submitNotification === undefined ? {} : { submitNotification: ports.submitNotification }),
    ...(ports.newsReadPort === undefined ? {} : { newsReadPort: ports.newsReadPort })
  })
  if (ports.registerIpc !== undefined) registerPostRunSourceIpc(ports.productId, ports.registerIpc)
}

/**
 * we-media 的运行时出口（§4.1.19 ① / §4.1.20.6）：平台自动装配按 manifest 的 `runtime.configure` 调一次。
 *
 * 收统一的 `CapabilityRuntimePorts`：平台能力走 `ports.*`（productId／dataDir／jobRuntime／log／
 * ipc.register／notifications.submit），不读产品自定义形状。读其他能力的口按 `ports.readPorts.get(...)`
 * 取（晚绑定）。
 *
 * 过渡：产品 bootstrap 仍传旧形状（`WeMediaLegacyRuntimePorts`），由同名重载接住；
 * 平台装配切换后删旧形状与重载。
 */
export function configureWeMediaRuntime(ports: CapabilityRuntimePorts | undefined): void
export function configureWeMediaRuntime(ports: WeMediaLegacyRuntimePorts): void
export function configureWeMediaRuntime(ports: CapabilityRuntimePorts | WeMediaLegacyRuntimePorts | undefined): void {
  if (ports === undefined) {
    applyRuntime(undefined)
    return
  }
  if ('notifications' in ports && 'ipc' in ports) {
    const workLog = workLogOf(ports)
    if (workLog === undefined) {
      throw new Error('we-media-runtime-worklog-port-missing')
    }
    const intelligence = ports.readPorts.get<{ postNewsReadPort?: PostNewsReadPort }>('intelligence')
    applyRuntime({
      productId: ports.productId,
      workLog,
      dataDir: ports.dataDir,
      jobRuntime: ports.jobRuntime,
      ...(ports.log === undefined ? {} : { log: ports.log }),
      submitNotification: (request) => ports.notifications.submit(request),
      registerIpc: ports.ipc.register,
      ...(intelligence?.postNewsReadPort === undefined ? {} : { newsReadPort: intelligence.postNewsReadPort })
    })
    return
  }
  const legacy = ports
  applyRuntime({
    productId: legacy.productId,
    workLog: legacy.workLog,
    dataDir: legacy.dataDir,
    jobRuntime: legacy.jobRuntime,
    ...(legacy.log === undefined ? {} : { log: legacy.log }),
    ...(legacy.submitNotification === undefined ? {} : { submitNotification: legacy.submitNotification }),
    ...(legacy.registerIpc === undefined ? {} : { registerIpc: legacy.registerIpc }),
    // 过渡：产品 bootstrap 旧路径还没有 readPorts，暂以静态读口兜底；平台装配切换后删。
    newsReadPort: legacyPostNewsReadPort
  })
}

export function weMediaRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}
