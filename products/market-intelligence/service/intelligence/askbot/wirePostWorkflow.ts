import { join } from 'node:path'

import type { AskBotWorkflow } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createPublishBoardStore, type PublishBoardStore } from '../store/publishBoardStore'
import type { WorkLogStore } from '../store/workLogStore'
import { createPostWorkflow } from './postWorkflow'
import { setPublishChannelPostRecordHook } from '@platform/desktop/main/composition/publishChannelPostTool'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/**
 * 发帖台留痕库：帖子是业务记录，自己的库（设计 §5.34），不跟分析快照混库。
 * 打不开就只关掉留痕——发帖照常，记录缺一行；错误进日志，不静默。
 */
export function createPublishBoardStoreIfAvailable(dataDir: string, log?: LogFn): PublishBoardStore | undefined {
  try {
    return createPublishBoardStore(openSqliteDatabase(join(dataDir, 'publish-board.sqlite')))
  } catch (error) {
    log?.('warn', 'publish-board-store-unavailable', {
      message: error instanceof Error ? error.message : String(error)
    })
    return undefined
  }
}

/** 注册发帖工作流（`post`）：没有它，祖师爷带 `workflow=post` 的调用走不到受理路径。 */
export function wirePostWorkflow(input: Readonly<{
  register: (name: string, workflow: AskBotWorkflow) => void
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  dataDir: string
  log?: LogFn
  /** 任务群登记（第 1 段）：不注入就不登记。 */
  registerTaskGroup?: Parameters<typeof createPostWorkflow>[0]['registerTaskGroup']
}>): void {
  const board = createPublishBoardStoreIfAvailable(input.dataDir, input.log)
  // 巳蛇自己发成功后，工具调这里写三表（谁发谁记账）。
  setPublishChannelPostRecordHook((record) => {
    if (board === undefined) return
    // 标题与正文分列存（2026-12-12 真机：标题在投递时丢了，记录里也要能分开查）。
    const title = record.title
    board.createPost({ id: record.requestKey, state: 'published', originKind: 'reader', now: record.at })
    board.appendVersion({
      postId: record.requestKey, version: 1, title,
      bodyJson: JSON.stringify({ paragraphs: record.body.split(/\n{2,}/u) }),
      bodyText: record.body, contentHash: record.requestKey + ':' + record.at,
      origin: 'writer', editor: 'writer'
    })
    board.appendAttempt({
      postId: record.requestKey, version: 1, attemptedAt: record.at,
      channelId: 'channel:enabled-targets', result: record.status === 'sent' ? 'sent' : 'unconfirmed', attemptNo: 1
    })
  })
  input.register('post', createPostWorkflow({
    selfPublish: true,
    workLog: input.workLog,
    ...(board === undefined ? {} : { board }),
    ...(input.registerTaskGroup === undefined ? {} : { registerTaskGroup: input.registerTaskGroup })
  }))
}
