import type { AskBotWorkflow } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'
import { setPostGenerationProgressReader, setPostGenerationRunner } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'
import { setSelfTestMemberSelector } from '@platform/desktop/main/bypassEmbed/bypassEmbedSelfTestMemberPolicy'

import type { WorkLogStore } from '../store/workLogStore'
import { createTaskGroupRegistry } from '../store/taskGroupRegistry'
import { registerSelfTestWorkLogSink } from './registerSelfTestWorkLogSink'
import { createPostGenerationRunner } from './postGenerationWorkflow'
import { selfTestMemberSelectorOf } from './selfTestMemberPolicy'
import { registerTaskGroupWithRoomId } from './taskGroupRoomRegistration'
import { wireSubmitDeliveryPorts } from './submitDeliveryPorts'
import { wirePostGenerationFallbackFinish } from './postGenerationFallbackFinish'
import { wireNewsWorkflow } from './wireNewsWorkflow'
import { wirePostWorkflow } from './wirePostWorkflow'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/**
 * 产品侧的两条 askBot 工作流一起注册：`post`（巳蛇发帖台）与 `news`（申猴四跳新闻链）。
 *
 * 为什么合成一处：两者注册表、留痕库、装配位置都相同，各写一行会让启动文件为「再加一条工作流」
 * 每次长三行，而 `bootstrap.ts` 已顶在体积基线上。新增工作流时只在这里加一行。
 */
export function wireAskBotWorkflows(input: Readonly<{
  register: (name: string, workflow: AskBotWorkflow) => void
  workLog: Pick<WorkLogStore, 'appendWorkLog' | 'detail' | 'list' | 'statusSummary'>
  dataDir: string
  log?: LogFn
  /** 任务群登记（第 1 段）：给数据库就自己建注册表；也可直接注入 registerTaskGroup。 */
  registerTaskGroup?: Parameters<typeof wirePostWorkflow>[0]['registerTaskGroup']
  database?: import('node:sqlite').DatabaseSync
  /** 推手机（自测结论用）：不传就只写记录、不推——不假装推过。 */
  submitNotification?: (request: import('@platform/notifications/contracts/notificationSubmitContracts').NotificationSubmitRequest) => Promise<unknown>
}>): void {
  const registryRegister = input.registerTaskGroup ?? (input.database === undefined ? undefined : createTaskGroupRegistry(input.database).register)
  /**
   * 阶段 1（2026-12-13）：发帖链路的群是模型建的，登记那一刻补 roomId——按群名问平台要 id。
   * 解析不到就写 null 并让登记表记 `task-group-room-unknown`（既有口径），**绝不用群名当 id**。
   */
  const registerTaskGroup = registryRegister === undefined
    ? undefined
    : registerTaskGroupWithRoomId({ register: registryRegister })
  // 「测试群能力」的结论落点：平台跑自测、这里写记录（平台不碰产品数据）。
  registerSelfTestWorkLogSink({
    workLog: input.workLog,
    ...(input.log === undefined ? {} : { log: input.log }),
    ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification })
  })
  /**
   * 自测成员的选择口径（2026-12-13）：产品启动时注册进平台的选择位。
   * **不注册就等于「挑不到」**，按钮会如实报「成员选择位未注册」——不兜底、不猜。
   */
  setSelfTestMemberSelector(selfTestMemberSelectorOf(input.workLog))
  /**
   * 「生成帖子」新线（2026-12-13）：不碰巳蛇现有发帖链路，另起一条走群任务运行时。
   * 素材从新闻库读，成员与留痕口径都在本文件旁边那个 runner 里。
   */
  /**
   * 进度口（2026-12-13 用户：祖师爷要能查「这单怎么样了」）：只读——按 workKey 取最新一版，
   * 不写、不改状态、不触发任何动作。没这一行，工具如实回「查不到这一单」。
   */
  setPostGenerationProgressReader((workKey) => {
    const detail = input.workLog.detail(workKey)
    const latest = detail?.items.at(-1)
    if (latest === undefined) return undefined
    const payload = (latest.payload ?? {}) as Record<string, unknown>
    const detailText = typeof payload.detail === 'string' ? payload.detail.trim() : ''
    const settled = latest.status === 'succeeded' || latest.status === 'failed'
    return {
      workKey,
      status: latest.status,
      detail: detailText,
      settled
    }
  })
  // 显式提交通道（2026-12-14）：11 个标记与留痕字段表的语义在这里注册一次，平台工具只留通道。
  wireSubmitDeliveryPorts()
  // 兜底收口（用户 2026-12-14）：业务侧没上报、平台查不到这单时，小道童可代报一次——记录由这里写。
  wirePostGenerationFallbackFinish(
    input.workLog,
    ...(input.submitNotification === undefined ? [] : [input.submitNotification]),
    (event: string, fields?: Record<string, unknown>) => input.log?.('info', event, fields)
  )
  setPostGenerationRunner(createPostGenerationRunner({
    workLog: input.workLog,
    dataDir: input.dataDir,
    ...(input.log === undefined ? {} : { log: input.log }),
    // 推手机：同一套通知入口（namespace='test'），没传就只写记录。
    ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification })
  }))
  wirePostWorkflow({
    register: input.register,
    workLog: input.workLog,
    dataDir: input.dataDir,
    ...(input.log === undefined ? {} : { log: input.log }),
    ...(registerTaskGroup === undefined ? {} : { registerTaskGroup })
  })
  wireNewsWorkflow({
    register: input.register,
    dataDir: input.dataDir,
    ...(input.log === undefined ? {} : { log: input.log })
  })
}
