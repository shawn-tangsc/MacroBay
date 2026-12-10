import type { AskBotWorkflow } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

import type { WorkLogStore } from '../store/workLogStore'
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
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  dataDir: string
  log?: LogFn
}>): void {
  wirePostWorkflow({
    register: input.register,
    workLog: input.workLog,
    dataDir: input.dataDir,
    ...(input.log === undefined ? {} : { log: input.log })
  })
  wireNewsWorkflow({
    register: input.register,
    dataDir: input.dataDir,
    ...(input.log === undefined ? {} : { log: input.log })
  })
}
