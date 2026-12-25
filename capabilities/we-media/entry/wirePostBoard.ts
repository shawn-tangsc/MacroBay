import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createPublishBoardStore, type PublishBoardStore } from '../store/publishBoardStore'
import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { createPostRunSourceReader, setPostRunSourceReader } from '../contracts/postRunSourceReader'
import { createPostBoardListReader, setPostBoardListReader } from '../contracts/postBoardListReader'
import { createCandidateReader, setCandidateReader } from '../contracts/candidateReader'
import { createCandidateToolPort, setCandidateToolPort } from '../candidates/candidateToolPorts'
import {
  setCandidateJobPort,
  setCandidatePoolTrimScheduleSync,
  setCandidateScoreScheduleSync,
  setCandidateTimelinessScheduleSync,
  syncCandidateScoreSchedule,
  syncCandidatePoolTrimSchedule,
  syncCandidateTimelinessSchedule
} from '../candidates/candidateJobPorts'
import { candidatePoolTrimJobDefinition, candidateScoreJobDefinition, candidateTimelinessJobDefinition } from '../candidates/candidateJobSchedule'
import { createCandidateMediaPort, setCandidateMediaPort } from '../candidates/candidateMedia'
import {
  WE_MEDIA_CANDIDATE_GATE_JOB, WE_MEDIA_CANDIDATE_POOL_TRIM_JOB,
  WE_MEDIA_CANDIDATE_SCORE_JOB, WE_MEDIA_CANDIDATE_TIMELINESS_JOB
} from '../contracts/candidateJobIds'
import { setPublishChannelPostRecordHook } from '@platform/channels/publishChannelPostCore'
import { setPersistedPostPublishedLookup } from '@platform/channels/channelPostDeliveryOnce'
import { setPostSenderHeadProvider } from '@platform/channels/channelPostDeliveryOnce'
import { postGenerationSenderHeadOf } from '../workflow/postGenerationNotifier'
import { setUpdateWorkStatusPort } from '@platform/desktop/main/mcp/tools/updateWorkStatusTool'
import { setStaleWorkReader } from '@platform/desktop/main/composition/staleWorkTrigger'
import { findStaleWorkRows, staleWorkGoalOf } from '../records/staleWorkSweep'
import { writeAskBotWorkLog } from '../records/askBotWorkLogSink'
import { writeBackPublishedPost } from '../records/postPublishWriteBack'
import {
  SNAKE_STREAM_ACTOR, appendWeMediaStreamLine, shortTitleOf
} from '../candidates/streamLines'

/**
 * 发帖台这台机器的**接线部分**（2026-12-15 从 `wirePostWorkflow.ts` 拆出来）。
 *
 * 为什么拆：那个文件原先干两件事——① 注册旧发帖工作流（`workflow=post`，2026-12-15 用户定删）；
 * ② 接发布台的记账与只读端口。第 ② 件与新链路无关，必须留下：
 * ```
 * 帖子库打开            publish-board.sqlite（殿详情读历史 askbot: 单的正文／留痕／投递尝试）
 * 发布记账 hook         巳蛇 publish_channel_post 成功后写三表＋补写记录
 * 发送者头              🐍 巳蛇 · 新闻编辑部（角色表来的，不手写）
 * 死账只读口            祖师爷巡检用，没有死账就 count 0
 * 写终态端口            update_work_status：只许终态、必须带证据
 * ```
 * 所以这里**只接线、不注册任何 workflow**；旧链路删掉后，这台机器照旧在跑。
 */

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

/** 发帖台端口接线（不注册 workflow）。 */
export function wirePostBoard(input: Readonly<{
  workLog: Pick<PostWorkLogStorePort, 'appendWorkLog' | 'detail' | 'list'>
  dataDir: string
  jobRuntime?: JobRuntime
  log?: LogFn
}>): void {
  const board = createPublishBoardStoreIfAvailable(input.dataDir, input.log)
  // 启动对账（2026-12-24）：收口上一进程遗留的空壳在编稿；只做这一次，不加定时扫描、不叫醒任何 bot。
  if (board !== undefined) {
    try {
      const swept = board.reconcileEmptyWritingPosts()
      if (swept.discarded.length > 0 || swept.released > 0) {
        input.log?.('info', 'we-media-empty-writing-discarded', {
          posts: swept.discarded, released: swept.released
        })
        if (swept.discarded.length > 0) {
          appendWeMediaStreamLine({
            actorKey: SNAKE_STREAM_ACTOR, actionKey: 'sweep', resultKey: 'sweep',
            resultParams: { n: swept.discarded.length }, routine: true
          })
        }
      }
    } catch (error) {
      input.log?.('warn', 'we-media-empty-writing-sweep-failed', {
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  /**
   * 频道里那条也要有发送者头（2026-12-14 用户「这个推送的巳蛇的头呢」）：取法与通知推送同一处
   * （角色表 → `🐍 巳蛇 · 新闻编辑部`），平台不手写名字，也不把这一行写进记录。
   */
  setPostSenderHeadProvider(() => postGenerationSenderHeadOf())
  // §9.21 重启后的「已发布」持久判据：发帖库 published 或工作记录 delivery sent/unconfirmed。
  setPersistedPostPublishedLookup((workKey) => {
    if (board !== undefined) {
      try {
        const post = board.getPost(workKey)
        if (post?.state === 'published') {
          return {
            status: 'sent' as const,
            ...(Number.isFinite(post.updatedAt) ? { at: post.updatedAt } : {}),
            post: { title: post.version.title, body: post.version.bodyText }
          }
        }
      } catch { /* 读不到时回落工作记录 */ }
    }
    try {
      const latest = input.workLog.detail(workKey).items.at(-1)
      const payload = typeof latest?.payload === 'object' && latest.payload !== null
        ? latest.payload as Record<string, unknown>
        : undefined
      const delivery = payload !== undefined && typeof payload.delivery === 'object' && payload.delivery !== null
        ? payload.delivery as Record<string, unknown>
        : undefined
      const state = delivery?.state
      if (state === 'sent' || state === 'unconfirmed') {
        const at = typeof delivery?.at === 'number' && Number.isFinite(delivery.at) ? delivery.at : undefined
        const post = payload !== undefined && typeof payload.post === 'object' && payload.post !== null
          ? payload.post as Record<string, unknown>
          : undefined
        const postTitle = typeof post?.title === 'string' ? post.title : ''
        const postBody = typeof post?.body === 'string' ? post.body : ''
        return {
          status: state,
          ...(at === undefined ? {} : { at }),
          ...(postTitle.trim() !== '' || postBody.trim() !== ''
            ? { post: { title: postTitle, body: postBody } }
            : {})
        }
      }
    } catch { /* 读不到不阻断 */ }
    return undefined
  })
  // 巳蛇自己发成功后，工具调这里写三表（谁发谁记账）。
  setPublishChannelPostRecordHook((record) => {
    // 先补写记录（与 board 是否可用无关：成品的唯一凭据在这条链上）。
    writeBackPublishedPost(input.workLog, record)
    const publishTitle = shortTitleOf(record.title)
    if (record.status === 'sent') {
      appendWeMediaStreamLine({ actorKey: SNAKE_STREAM_ACTOR, actionKey: 'publish', resultKey: 'published', resultParams: { title: publishTitle } })
    } else if (record.status === 'unconfirmed') {
      appendWeMediaStreamLine({ actorKey: SNAKE_STREAM_ACTOR, actionKey: 'publish', resultKey: 'unconfirmed', resultParams: { title: publishTitle } })
    } else if (record.status === 'no-channel') {
      appendWeMediaStreamLine({ actorKey: SNAKE_STREAM_ACTOR, actionKey: 'publish', resultKey: 'publishNoChannel', resultParams: { title: publishTitle }, failure: true })
    } else {
      appendWeMediaStreamLine({ actorKey: SNAKE_STREAM_ACTOR, actionKey: 'publish', resultKey: 'publishFailed', resultParams: { title: publishTitle }, failure: true })
    }
    if (board === undefined) return
    // 标题与正文分列存（2026-12-12 真机：标题在投递时丢了，记录里也要能分开查）。
    const title = record.title
    // §9.15：sent/unconfirmed＝已发；failed/no-channel＝不标已发（discarded，两列不显示），但稿与失败尝试都留。
    const published = record.status === 'sent' || record.status === 'unconfirmed'
    const boardState = published ? 'published' : 'discarded'
    // origin_ref 也写完整单号：抽屉/殿按完整号查，缺了它两处永远对不上（2026-12-12 真机 id 存成短号）。
    const filled = board.fillOpenedVersion({
      postId: record.requestKey, version: 1, title,
      bodyJson: JSON.stringify({ paragraphs: record.body.split(/\n{2,}/u) }),
      bodyText: record.body, contentHash: record.requestKey + ':' + record.at,
      origin: 'writer', editor: 'writer'
    })
    if (filled === 'filled') {
      // 候选挑选起单时已在 onStart 开了在编行（originKind=candidate）；成帖只补版本并推进到 published。
      board.setPostState(record.requestKey, boardState, record.at)
    } else {
      board.createPost({ id: record.requestKey, originRef: record.requestKey, state: boardState, originKind: 'reader', now: record.at })
      board.appendVersion({
        postId: record.requestKey, version: 1, title,
        bodyJson: JSON.stringify({ paragraphs: record.body.split(/\n{2,}/u) }),
        bodyText: record.body, contentHash: record.requestKey + ':' + record.at,
        origin: 'writer', editor: 'writer'
      })
    }
    board.appendAttempt({
      postId: record.requestKey, version: 1, attemptedAt: record.at,
      channelId: 'channel:enabled-targets',
      result: published ? (record.status === 'sent' ? 'sent' : 'unconfirmed') : 'failed',
      ...(published ? {} : { failureCode: record.status }),
      attemptNo: 1
    })
    // 成帖：这一单挑中的候选 → used（已选进订单的候选不因到期改状态）；没发出去不标已用。
    if (published) board.markCandidatesUsedByPost(record.requestKey)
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
  // 只读那一半登记在这里（殿抽屉读正文／留痕／投递尝试）：IPC 那边按 `workLog.postRunSource` 取。
  setPostRunSourceReader(board === undefined ? undefined : createPostRunSourceReader(board))
  // 发帖两列只读列表同一份端口：帖子库打不开＝读不到（不画成空列表）。
  setPostBoardListReader(board === undefined ? undefined : createPostBoardListReader(board))
  // 候选两池只读（S2）：同样以帖子库能打开为前提，没开＝读不到。
  setCandidateReader(board === undefined ? undefined : createCandidateReader(board))
  // S3 候选工具的唯一写口/读口（供平台 MCP/agent 工具调用）；库打不开＝工具报未接线。
  setCandidateToolPort(board === undefined ? undefined : createCandidateToolPort(board))
  // 候选初读/到期作业端口（@platform/jobs）：写/判定/重试成功后 enqueueManual；不另造定时器。
  const scoreScheduleSync = board === undefined || input.jobRuntime === undefined
    ? undefined
    : (hasPending: boolean): void => {
        if (hasPending) input.jobRuntime!.setSchedule(candidateScoreJobDefinition())
        else input.jobRuntime!.removeSchedule(WE_MEDIA_CANDIDATE_SCORE_JOB)
      }
  setCandidateScoreScheduleSync(scoreScheduleSync)
  const timelinessScheduleSync = board === undefined || input.jobRuntime === undefined
    ? undefined
    : (hasPending: boolean): void => {
        if (hasPending) input.jobRuntime!.setSchedule(candidateTimelinessJobDefinition())
        else input.jobRuntime!.removeSchedule(WE_MEDIA_CANDIDATE_TIMELINESS_JOB)
      }
  setCandidateTimelinessScheduleSync(timelinessScheduleSync)
  const poolTrimScheduleSync = board === undefined || input.jobRuntime === undefined
    ? undefined
    : (hasPending: boolean): void => {
        if (hasPending) input.jobRuntime!.setSchedule(candidatePoolTrimJobDefinition())
        else input.jobRuntime!.removeSchedule(WE_MEDIA_CANDIDATE_POOL_TRIM_JOB)
      }
  setCandidatePoolTrimScheduleSync(poolTrimScheduleSync)
  setCandidateJobPort(board === undefined || input.jobRuntime === undefined
    ? undefined
    : {
        enqueueGate: async () => { await input.jobRuntime!.enqueueManual(WE_MEDIA_CANDIDATE_GATE_JOB) },
        hasInFlightGate: () => board.inFlightGateId() !== undefined,
        hasPendingGate: () => board.hasPendingGate(),
        claimNextGate: (sessionId) => board.claimNextPendingGate(sessionId),
        failGate: (failure) => board.failGateCandidate(failure),
        sweepGateTimeouts: (timeoutMs) => board.sweepTimedOutGates(timeoutMs),
        expireCandidates: () => board.expireCandidates().expired,
        pendingScoreCandidates: (limit, maxChars) => board.pendingScoreCandidates(limit, maxChars),
        hasUnscoredCandidates: () => board.hasUnscoredCandidates(),
        activeScoreBatch: () => board.activeScoreBatch(),
        createScoreBatch: (value) => board.createScoreBatch(value),
        discardScoreBatch: (batchId) => board.discardScoreBatch(batchId),
        expireScoreBatches: () => board.expireScoreBatches(),
        pendingTimelinessCandidates: (limit, maxChars) => board.pendingTimelinessCandidates(limit, maxChars),
        hasPendingTimelinessCandidates: () => board.hasPendingTimelinessCandidates(),
        activeTimelinessBatch: () => board.activeTimelinessBatch(),
        createTimelinessBatch: (value) => board.createTimelinessBatch(value),
        discardTimelinessBatch: (batchId) => board.discardTimelinessBatch(batchId),
        hasPoolOverCap: () => board.hasPoolOverCap(),
        poolTrimPlan: (context) => board.poolTrimPlan(context),
        applyPoolTrim: (plan) => board.applyPoolTrim(plan),
        poolTrimBackupDir: () => join(input.dataDir, '..', '..', 'logs'),
        ...(input.log === undefined ? {} : { log: input.log })
      })
  if (board !== undefined && input.jobRuntime !== undefined) {
    syncCandidateScoreSchedule(board.hasUnscoredCandidates())
    syncCandidateTimelinessSchedule(board.hasPendingTimelinessCandidates())
    syncCandidatePoolTrimSchedule(board.hasPoolOverCap())
  }
  // 候选图片/链接读取端口：图片落 we-media 专属的 contentAddressedBlobs 目录；链接走平台 publicPageReader。
  setCandidateMediaPort(board === undefined
    ? undefined
    : createCandidateMediaPort({ dataDir: input.dataDir }))
}
