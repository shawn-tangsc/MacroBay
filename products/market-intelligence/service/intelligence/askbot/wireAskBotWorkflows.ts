import type { AskBotWorkflow } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

import type { WorkLogStore } from '../store/workLogStore'
import { createTaskGroupRegistry } from '../store/taskGroupRegistry'
import { setSelfTestMemberSelector } from '@platform/desktop/main/bypassEmbed/bypassEmbedSelfTestMemberPolicy'

import { registerSelfTestWorkLogSink } from './registerSelfTestWorkLogSink'
import { selfTestMemberSelectorOf } from './selfTestMemberPolicy'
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
  const registerTaskGroup = input.registerTaskGroup ?? (input.database === undefined ? undefined : createTaskGroupRegistry(input.database).register)
  // 「测试群能力」的结论落点：平台跑自测、这里写记录（平台不碰产品数据）。
  /**
   * 自测成员的选择口径（2026-12-13）：产品启动时注册进平台的选择位。
   * **不注册就等于「挑不到」**，按钮会如实报「成员选择位未注册」——不兜底、不猜。
   */
  setSelfTestMemberSelector(selfTestMemberSelectorOf(input.workLog))
  registerSelfTestWorkLogSink({
    workLog: input.workLog,
    ...(input.log === undefined ? {} : { log: input.log }),
    ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification })
  })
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
