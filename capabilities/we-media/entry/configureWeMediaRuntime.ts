import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { JobRuntime } from '@platform/jobs'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import { setPostCandidateToolPorts } from '@platform/desktop/main/mcp/tools/postCandidateTools'
import {
  setPostCandidateDirectStart,
  setPostCandidatePickRequest
} from '@platform/ai/agent/frameworks/dsh/registerDshIpc'

import type { PostNewsReadPort } from '../contracts/newsPort'
import {
  registerPostCandidateSourceReadPort,
  type PostCandidateSourceBloggerGrowthAlertsQuery,
  type PostCandidateSourceBloggerGrowthAlertsView,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import { registerCandidateIpc } from '../ipc/candidateIpc'
import { registerPostBoardListIpc } from '../ipc/postBoardIpc'
import { registerPostSendIpc } from '../ipc/postSendIpc'
import { registerPostRunSourceIpc } from '../ipc/postRunSourceIpc'
import { applyCandidateJobSchedules } from '../candidates/candidateJobSchedule'
import { wireCandidateToolPorts } from '../candidates/wireCandidateTools'
import { createCandidatePickRequest } from '../candidates/candidatePickRequest'
import { createCandidateDirectStart } from '../candidates/candidateDirectStart'
import { setCandidatePoolTrimScheduleSync, setCandidateScoreScheduleSync } from '../candidates/candidateJobPorts'
import { wirePostGenerationStack } from './wirePostGenerationStack'
import { wirePostAskBotWorkflow } from './wirePostAskBotWorkflow'
import { wirePostSourcePackReadGate } from './postSourcePackReadGate'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void

/** we-media 用到的 WorkLog 端口（形状取自平台 `WorkLogStoreCore`，不是产品类型）。 */
type WeMediaWorkLogPort = Pick<WorkLogStoreCore, 'appendWorkLog' | 'detail' | 'list' | 'statusSummary'>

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
  /** 候选来源读口：热点 worthy / 博主帖（intelligence 的 `postCandidateSourceReadPort`）。 */
  candidateSourceReadPort?: PostCandidateSourceReadPort
  askOtherBot?: (goal: { botName: string; goal: string }) => Promise<import('@platform/ai/agent/capabilities/askBot').AskOtherResult>
}>

let configuredRuntime: ConfiguredWeMediaRuntime | undefined

function applyRuntime(ports: ConfiguredWeMediaRuntime | undefined): void {
  configuredRuntime = ports
  registerPostCandidateSourceReadPort(ports?.candidateSourceReadPort)
  wirePostSourcePackReadGate(ports !== undefined)
  if (ports === undefined) {
    setPostCandidateToolPorts(null)
    setPostCandidatePickRequest(undefined)
    setPostCandidateDirectStart(undefined)
    setCandidateScoreScheduleSync(undefined)
    setCandidatePoolTrimScheduleSync(undefined)
    return
  }
  const withLog = ports.log === undefined ? {} : { log: ports.log }
  wirePostGenerationStack({ workLog: ports.workLog, jobRuntime: ports.jobRuntime, ...withLog })
  wirePostAskBotWorkflow({
    workLog: ports.workLog,
    dataDir: ports.dataDir,
    jobRuntime: ports.jobRuntime,
    ...withLog,
    ...(ports.submitNotification === undefined ? {} : { submitNotification: ports.submitNotification }),
    ...(ports.newsReadPort === undefined ? {} : { newsReadPort: ports.newsReadPort }),
    ...(ports.askOtherBot === undefined ? {} : { askOtherBot: ports.askOtherBot })
  })
  if (ports.registerIpc !== undefined) {
    registerPostRunSourceIpc(ports.productId, ports.registerIpc)
    registerPostBoardListIpc(ports.productId, ports.registerIpc)
    registerPostSendIpc(ports.productId, ports.registerIpc)
    registerCandidateIpc(ports.productId, ports.registerIpc)
  }
  applyCandidateJobSchedules(ports.jobRuntime)
  // 平台候选工具外壳（postCandidateTools）只做 schema/转发；handler 在这里接上，否则一直回「未接线」。
  wireCandidateToolPorts()
  setPostCandidatePickRequest(createCandidatePickRequest())
  setPostCandidateDirectStart(createCandidateDirectStart())
}

/**
 * we-media 的运行时出口（§4.1.19 ① / §4.1.20.6）：平台自动装配按 manifest 的 `runtime.configure` 调一次。
 *
 * 只收统一的 `CapabilityRuntimePorts`：平台能力走 `ports.*`（productId／dataDir／jobRuntime／log／
 * workLog／ipc.register／notifications.submit）；读其他能力按 `ports.readPorts.get(...)` 取（晚绑定：
 * 新闻读口从 `intelligence` 的 readPorts 取 `postNewsReadPort`）。不再收产品自定义形状，也不静态
 * import `@capabilities/intelligence` 的 `postNewsReadPort`。
 */
export function configureWeMediaRuntime(ports: CapabilityRuntimePorts | undefined): void {
  if (ports === undefined) {
    applyRuntime(undefined)
    return
  }
  const intelligence = ports.readPorts.get<{
    postNewsReadPort?: PostNewsReadPort
    postCandidateSourceReadPort?: PostCandidateSourceReadPort
    readBloggerGrowthAlerts?: (input: PostCandidateSourceBloggerGrowthAlertsQuery) => Promise<PostCandidateSourceBloggerGrowthAlertsView>
  }>('intelligence')
  const candidateSourceReadPort: PostCandidateSourceReadPort | undefined = intelligence?.postCandidateSourceReadPort === undefined
    ? undefined
    : {
        ...intelligence.postCandidateSourceReadPort,
        ...(intelligence.readBloggerGrowthAlerts === undefined
          ? {}
          : { readBloggerGrowthAlerts: intelligence.readBloggerGrowthAlerts })
      }
  applyRuntime({
    productId: ports.productId,
    workLog: ports.workLog,
    dataDir: ports.dataDir,
    jobRuntime: ports.jobRuntime,
    ...(ports.log === undefined ? {} : { log: ports.log }),
    submitNotification: (request) => ports.notifications.submit(request),
    registerIpc: ports.ipc.register,
    ...(intelligence?.postNewsReadPort === undefined ? {} : { newsReadPort: intelligence.postNewsReadPort }),
    ...(candidateSourceReadPort === undefined ? {} : { candidateSourceReadPort }),
    ...(ports.webSearch?.askOtherBot === undefined ? {} : { askOtherBot: ports.webSearch.askOtherBot })
  })
}

export function weMediaRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}
