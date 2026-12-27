import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { JobRuntime } from '@platform/jobs'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import { setPostCandidateToolPorts } from '@platform/desktop/main/mcp/tools/postCandidateTools'
import {
  setPostCandidateDirectStart,
  setPostCandidatePoolDelete,
  setPostCandidatePickRequest
} from '@platform/ai/agent/capabilities/postGeneration'

import type { PostNewsReadPort } from '../contracts/newsPort'
import {
  setPostAnalysisEvidenceReader,
  type PostAnalysisEvidenceEventWatchPort
} from '../contracts/postAnalysisEvidence'
import type {
  PostAnalysisEvidenceAnalysisRepositoryPort,
  PostAnalysisEvidenceReaderDeps,
  PostAnalysisEvidenceWorkLogPort
} from '../evidence/postAnalysisEvidenceReader'
import { createPostAnalysisEvidenceReader } from '../evidence/postAnalysisEvidenceReader'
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
import { setCandidateToolPort } from '../candidates/candidateToolPorts'
import { createCandidatePickRequest } from '../candidates/candidatePickRequest'
import { createCandidateDirectStart } from '../candidates/candidateDirectStart'
import { createCandidatePoolDelete } from '../candidates/candidatePoolDelete'
import {
  setInternalAnalysisSeriesRepository,
  type InternalAnalysisRepositoryLike
} from '../candidates/internalAnalysisFamily'
import { setCandidatePoolTrimScheduleSync } from '../candidates/candidateJobPorts'
import { wirePostGenerationStack } from './wirePostGenerationStack'
import { wirePostAskBotWorkflow } from './wirePostAskBotWorkflow'
import { wirePostSourcePackReadGate } from './postSourcePackReadGate'
import { setPostgenTrialControlReader } from '../workflow/postGenerationTrial'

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
  now?: () => string
  analysisRepository?: PostAnalysisEvidenceAnalysisRepositoryPort
  /** 晚绑定 event-watch 的公开证据读口（未接线/未实现时证据读口如实回 archive-unavailable）。 */
  eventWatchEvidencePort?: () => PostAnalysisEvidenceEventWatchPort | undefined
}>

let configuredRuntime: ConfiguredWeMediaRuntime | undefined

function applyRuntime(ports: ConfiguredWeMediaRuntime | undefined): void {
  configuredRuntime = ports
  registerPostCandidateSourceReadPort(ports?.candidateSourceReadPort)
  wirePostSourcePackReadGate(ports !== undefined)
  if (ports === undefined) {
    setPostCandidateToolPorts(null)
    setCandidateToolPort(undefined)
    setPostCandidatePickRequest(undefined)
    setPostCandidateDirectStart(undefined)
    setPostCandidatePoolDelete(undefined)
    setCandidatePoolTrimScheduleSync(undefined)
    setInternalAnalysisSeriesRepository(undefined)
    setPostAnalysisEvidenceReader(undefined)
    setPostgenTrialControlReader(undefined)
    return
  }
  setPostAnalysisEvidenceReader(createPostAnalysisEvidenceReader({
    ...(ports.analysisRepository === undefined ? {} : { analysisRepository: ports.analysisRepository }),
    ...(ports.workLog === undefined ? {} : { workLog: ports.workLog as PostAnalysisEvidenceWorkLogPort }),
    ...(ports.eventWatchEvidencePort === undefined ? {} : { eventWatch: ports.eventWatchEvidencePort }),
    ...(ports.now === undefined ? {} : { now: ports.now })
  }))
  const withLog = ports.log === undefined ? {} : { log: ports.log }
  setInternalAnalysisSeriesRepository(ports.analysisRepository as unknown as InternalAnalysisRepositoryLike)
  // §9.37 manual 定义常驻注册要先于候选写口/启动入队，否则 enqueueManual 找不到定义。
  applyCandidateJobSchedules(ports.jobRuntime)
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
  // 平台候选工具外壳（postCandidateTools）只做 schema/转发；handler 在这里接上，否则一直回「未接线」。
  wireCandidateToolPorts()
  setPostCandidatePickRequest(createCandidatePickRequest())
  setPostCandidateDirectStart(createCandidateDirectStart())
  setPostCandidatePoolDelete(createCandidatePoolDelete())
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
    now: () => ports.now(),
    analysisRepository: ports.analysisRepository,
    eventWatchEvidencePort: () => ports.readPorts.get('event-watch'),
    ...(intelligence?.postNewsReadPort === undefined ? {} : { newsReadPort: intelligence.postNewsReadPort }),
    ...(candidateSourceReadPort === undefined ? {} : { candidateSourceReadPort }),
    ...(ports.webSearch?.askOtherBot === undefined ? {} : { askOtherBot: ports.webSearch.askOtherBot })
  })
}

export function weMediaRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}
