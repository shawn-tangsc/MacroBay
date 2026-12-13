import { join } from 'node:path'

import type { AskBotWorkflow } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createPublishBoardStore, type PublishBoardStore } from '../store/publishBoardStore'
import type { WorkLogStore } from '../store/workLogStore'
import { createPostRunSourceReader, setPostRunSourceReader } from './postRunSource'
import { createPostWorkflow } from './postWorkflow'
import {
  registerShortOrderAlias, setPublishChannelPostRecordHook, setShortOrderAliasFile
} from '@platform/desktop/main/composition/publishChannelPostTool'
import { setUpdateWorkStatusPort } from '@platform/desktop/main/composition/updateWorkStatusTool'
import { setStaleWorkReader } from '@platform/desktop/main/composition/staleWorkTrigger'
import { findStaleWorkRows, staleWorkGoalOf } from './staleWorkSweep'
import { writeAskBotWorkLog } from './askBotWorkLogSink'
import { setShortOrderAliasRegistrar } from './shortOrderAlias'
import { getGroupTailReaderForStartup } from '@platform/desktop/main/composition/askBotPlatformTool'
import { runPostTracesBackfill } from './backfillPostTraces'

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
  workLog: Pick<WorkLogStore, 'appendWorkLog' | 'detail' | 'list'>
  dataDir: string
  log?: LogFn
  /** 任务群登记（第 1 段）：不注入就不登记。 */
  registerTaskGroup?: Parameters<typeof createPostWorkflow>[0]['registerTaskGroup']
}>): void {
  const board = createPublishBoardStoreIfAvailable(input.dataDir, input.log)
  // 短号 → 完整单号的登记：产品侧只有「生成短号的那一刻」，平台侧的实现在装配处注入。
  // 以前这个函数写好了却没人调（只有测试在调），反查永远是空——2026-12-13 真机 `missing-request-key`。
  setShortOrderAliasRegistrar(registerShortOrderAlias)
  setShortOrderAliasFile(join(input.dataDir, 'short-order-aliases.json'))
  // 巳蛇自己发成功后，工具调这里写三表（谁发谁记账）。
  setPublishChannelPostRecordHook((record) => {
    if (board === undefined) return
    // 标题与正文分列存（2026-12-12 真机：标题在投递时丢了，记录里也要能分开查）。
    const title = record.title
    // origin_ref 也写完整单号：抽屉/殿按完整号查，缺了它两处永远对不上（2026-12-12 真机 id 存成短号）。
    // 2026-12-13 开单即落行之后，post 行已经在了：这里只推进状态，不重插（post 只许一行）。
    if (board.setPostState(record.requestKey, 'published', record.at) === 'absent') {
      board.createPost({ id: record.requestKey, originRef: record.requestKey, state: 'published', originKind: 'reader', now: record.at })
    }
    const version = {
      postId: record.requestKey, version: 1, title,
      bodyJson: JSON.stringify({ paragraphs: record.body.split(/\n{2,}/u) }),
      bodyText: record.body, contentHash: record.requestKey + ':' + record.at,
      origin: 'writer' as const, editor: 'writer' as const
    }
    // 开单时那行空版本已存在 → 补全它，不再插第二行（也不吞掉已经写进去的 timeline）。
    if (board.appendVersion(version) === 'existing') board.fillOpenedVersion(version)
    board.appendAttempt({
      postId: record.requestKey, version: 1, attemptedAt: record.at,
      channelId: 'channel:enabled-targets', result: record.status === 'sent' ? 'sent' : 'unconfirmed', attemptNo: 1
    })
  })
  // 死账触发点的只读那一半（产品读账；没有死账就返回 count 0，调用方不会叫模型）。
  setStaleWorkReader(() => {
    const rows = findStaleWorkRows({ workLog: input.workLog, ...(board === undefined ? {} : { board }), now: Date.now() })
    return { count: rows.length, goal: staleWorkGoalOf(rows) }
  })
  // 祖师爷的「写终态」端口（2026-12-12 用户定：光会说不行，得能改状态）：
  // 只许终态、必须带证据（工具侧校验）；同 workKey 同终态重复调用不新增行。
  setUpdateWorkStatusPort((request) => {
    if (!request.workKey.startsWith('askbot:')) return 'not-found'
    const detail = input.workLog.detail(request.workKey)
    const last = detail.items.at(-1)
    if (last === undefined) return 'not-found'
    if (last.status === request.status && last.summary === request.summary) return 'existing'
    if (last.status !== 'running') return 'not-terminal'
    const written = writeAskBotWorkLog(input.workLog, {
      kind: 'post', status: request.status, processText: null, deliverable: '',
      botName: '巳蛇 · 新闻编辑部', requestKey: request.workKey.slice('askbot:'.length),
      at: Date.now(), revision: last.revision + 1, object: '工作记录', step: 'final',
      summary: `${request.summary}（由祖师爷在巡检时改；证据：${request.evidenceRef}）`
    })
    return written === 'written' ? 'written' : written === 'duplicate' ? 'existing' : 'not-found'
  })
  input.register('post', createPostWorkflow({
    selfPublish: true,
    workLog: input.workLog,
    ...(board === undefined ? {} : { board }),
    ...(input.registerTaskGroup === undefined ? {} : { registerTaskGroup: input.registerTaskGroup })
  }))
  // 只读那一半登记在这里（殿抽屉读正文／留痕／投递尝试）：IPC 那边按 `workLog.postRunSource` 取。
  setPostRunSourceReader(board === undefined ? undefined : createPostRunSourceReader(board))
  // 启动补写（2026-12-13）：群原文只有应用进程读得到——留痕空着、群里有原文的最近几单补一次。
  // 不阻塞启动：下一拍再跑，读口当刻取（它那时才装好），失败只记日志。
  if (board !== undefined) {
    setTimeout(() => {
      const readGroupTail = getGroupTailReaderForStartup()
      void runPostTracesBackfill({ board, ...(readGroupTail === undefined ? {} : { readGroupTail }), ...(input.log === undefined ? {} : { log: input.log }) })
        .catch((error: unknown) => input.log?.('warn', 'askbot-traces-backfill-failed', { message: error instanceof Error ? error.message : String(error) }))
    }, 5_000)
  }
}
