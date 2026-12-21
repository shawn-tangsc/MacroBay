import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import type { JobRuntime } from '@platform/jobs'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import { registerPostRunSourceIpc } from '../ipc/postRunSourceIpc'
import { wirePostGenerationStack } from './wirePostGenerationStack'
import { wirePostAskBotWorkflow } from './wirePostAskBotWorkflow'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/**
 * we-media 的运行时出口（§4.1.19 ①）：平台自动装配按 manifest 的 `runtime.configure` 调一次。
 *
 * 产品 id 由平台端口注入，能力包不写死产品 id。端口只收平台/装配已有的对象：
 * - `workLog`、`jobRuntime`、`dataDir`、`log`：发帖线与兜底监看的装配依赖；
 * - `submitNotification`：推手机；事件 id / producer id 由本包通知身份常量补齐；
 * - `registerIpc`：有则把发帖记录只读口注册到产品 IPC（`postRunSource`）。
 */
export type WeMediaRuntimePorts = Readonly<{
  productId: string
  workLog: Pick<WorkLogStoreCore, 'appendWorkLog' | 'detail' | 'list' | 'statusSummary'>
  dataDir: string
  jobRuntime: JobRuntime
  log?: LogFn
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
  registerIpc?: ProductIpcRegistrar
}>

let configuredRuntime: WeMediaRuntimePorts | undefined

export function configureWeMediaRuntime(ports: WeMediaRuntimePorts | undefined): void {
  configuredRuntime = ports
  if (ports === undefined) return
  const withLog = ports.log === undefined ? {} : { log: ports.log }
  wirePostGenerationStack({ workLog: ports.workLog, jobRuntime: ports.jobRuntime, ...withLog })
  wirePostAskBotWorkflow({
    workLog: ports.workLog,
    dataDir: ports.dataDir,
    ...withLog,
    ...(ports.submitNotification === undefined ? {} : { submitNotification: ports.submitNotification })
  })
  if (ports.registerIpc !== undefined) registerPostRunSourceIpc(ports.productId, ports.registerIpc)
}

export function weMediaRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}
