import type { ChannelManagementResult } from './ChannelManagementContracts'
import type { ChannelManagementRepository } from './ChannelManagementRepository'
import { resumeRequestedChannels, type ChannelStartupResumeDeps } from './channelStartupResume'
import { createChannelLateResume } from './channelStartupResumeLate'

/**
 * 通道启动恢复的**编排口**：启动窗口内的快速退避 + 用尽之后的慢重试，是同一件事的两段。
 *
 * 单独成文件有两个理由：`ChannelManagementService` 已经贴着 500 行硬线（这一笔再往里塞就过线了）；
 * 而且这两段的「什么算瞬时失败、失败写哪张表、什么时候该停」必须只有一个出处——
 * 服务只暴露「开始恢复 / 推一拍晚重试 / 还有几条在等」，判定全在这里。
 *
 * 边界（与两个子模块一致，不在这里放宽）：
 * - 只恢复读者**开启意图还在**的通道；读者一关就停，绝不自动改读者的选择；
 * - 启动窗口 46 秒的快速退避只负责开机那一刻；用尽之后交给分钟级的晚重试，封顶 15 分钟；
 * - 晚重试不是「网络抖动兜底」：运行中连接断了归各 adapter 自己的重连链。
 */
export type ChannelResumeOptions = {
  /** 启动窗口的快速退避（测试注入；生产用 `CHANNEL_RESUME_RETRY_DELAYS_MS` 与真计时器）。 */
  retry?: { delaysMs: readonly number[]; wait: (ms: number) => Promise<void> }
  /** 晚重试的时钟与刻度（测试注入；生产用真时钟与 `CHANNEL_RESUME_LATE_RETRY_DELAYS_MS`）。 */
  late?: { nowMs: () => number; delaysMs?: readonly number[] }
  /**
   * 恢复失败的原因同步进运行日志面板（`channel_runtime_audits`）。
   * 闭集过滤由调用方做：这里只交事实，不判断哪个码值得给读者看。
   */
  recordRuntimeFailure?: (channelId: string, code: string) => void
  /** 「这次会走哪条代理」——晚重试只在 DIRECT → 有代理这个方向提前。 */
  proxyProbe?: () => Promise<string>
}

export type ChannelResumeSchedulerDeps = {
  repository: ChannelManagementRepository
  now: () => string
  canEnableAdapter: (channel: { state: string; type: string }) => boolean
  restart: (input: { id: string; actorId: string }) => Promise<ChannelManagementResult> | ChannelManagementResult
  requestEnable: (input: { id: string; actorId: string }) => Promise<ChannelManagementResult> | ChannelManagementResult
  disable: (input: { id: string; actorId: string }) => void
  options?: ChannelResumeOptions
}

export type ChannelResumeScheduler = {
  resumeRequested: () => Promise<void>
  resumePending: () => Promise<void>
  pendingCount: () => number
}

export function createChannelResumeScheduler(deps: ChannelResumeSchedulerDeps): ChannelResumeScheduler {
  const options = deps.options ?? {}
  const startup: ChannelStartupResumeDeps = {
    repository: deps.repository,
    now: deps.now,
    resumableChannelIds: () => deps.repository.resumableChannelIds(),
    readChannel: (id) => deps.repository.query.get(id),
    canEnableAdapter: deps.canEnableAdapter,
    restart: deps.restart,
    requestEnable: deps.requestEnable,
    disable: deps.disable,
    ...(options.retry === undefined ? {} : { retryDelaysMs: options.retry.delaysMs, wait: options.retry.wait }),
    ...(options.recordRuntimeFailure === undefined ? {} : { recordRuntimeFailure: options.recordRuntimeFailure })
  }
  const late = createChannelLateResume({
    ...startup,
    ...(options.late === undefined
      ? {}
      : { nowMs: options.late.nowMs, ...(options.late.delaysMs === undefined ? {} : { delaysMs: options.late.delaysMs }) }),
    ...(options.proxyProbe === undefined ? {} : { describeProxy: options.proxyProbe })
  })
  return {
    resumeRequested: () => resumeRequestedChannels(startup),
    resumePending: () => late.run(),
    pendingCount: () => late.pendingCount()
  }
}
