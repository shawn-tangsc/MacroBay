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
  requestCandidateScore,
  requestCandidateTimeliness,
  setCandidateJobPort,
  setCandidatePoolTrimScheduleSync,
  syncCandidatePoolTrimSchedule
} from '../candidates/candidateJobPorts'
import { candidatePoolTrimJobDefinition } from '../candidates/candidateJobSchedule'
import { createCandidateMediaPort, setCandidateMediaPort } from '../candidates/candidateMedia'
import { setHotTopicProofBackfillDataDir } from '../candidates/hotTopicProofBackfill'
import {
  WE_MEDIA_CANDIDATE_GATE_JOB, WE_MEDIA_CANDIDATE_POOL_TRIM_JOB,
  WE_MEDIA_CANDIDATE_SCORE_JOB, WE_MEDIA_CANDIDATE_TIMELINESS_JOB
} from '../contracts/candidateJobIds'
import { setPublishChannelPostRecordHook } from '@platform/channels/publishChannelPostCore'
import { setPersistedPostPublishedLookup, setPersistedPostStateLookup } from '@platform/channels/channelPostDeliveryOnce'
import { setPostSenderHeadProvider } from '@platform/channels/channelPostDeliveryOnce'
import { postGenerationSenderHeadOf } from '../workflow/postGenerationNotifier'
import { setUpdateWorkStatusPort } from '@platform/desktop/main/mcp/tools/updateWorkStatusTool'
import { setStaleWorkReader } from '@platform/desktop/main/composition/staleWorkTrigger'
import { findStaleWorkRows, staleWorkGoalOf } from '../records/staleWorkSweep'
import { writeAskBotWorkLog } from '../records/askBotWorkLogSink'
import { writeBackPublishedPost, writeConfirmedPublishedPost } from '../records/postPublishWriteBack'
import { setPostReadyWriter } from '../workflow/postGenerationReadyPort'
import { setPostSendHandler } from '../contracts/postSend'
import { createPostSendHandler } from './postSendService'
import { createPublishChannelPostRecordHook } from './publishChannelPostRecordHook'
import {
  dissolveGroupTargetOf, isPlaceholderPostGroupName, runPostGroupDissolve
} from '../groups/postGroupDissolve'
import type { AskOtherResult } from '@platform/ai/agent/capabilities/askBot'
import { groupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import { groupNameOfPostId } from '../contracts/postGroupName'
import {
  SNAKE_STREAM_ACTOR, appendSendStreamLineOf, appendWeMediaStreamLine
} from '../candidates/streamLines'
import type { CandidateHighScoreNotificationDraft } from '../notifications/candidateHighScoreNotice'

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
  askOtherBot?: (goal: { botName: string; goal: string }) => Promise<AskOtherResult>
  /** §9.48.3 高分候选推手机（事件 id/producerId 由 wirePostAskBotWorkflow 包装补上；未传只日志不假报）。 */
  notifyCandidateHighScore?: (draft: CandidateHighScoreNotificationDraft) => Promise<unknown> | void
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
  // §9.34 成稿写口：生成收口成功且 finalReadyOf → ready + 候选 used（不发 attempt、不自动发布）。
  setPostReadyWriter(board === undefined ? undefined : (input) => board.markPostReadyOf({
    postId: input.workKey, title: input.title, body: input.body, at: input.at
  }))
  setPostSendHandler(board === undefined ? undefined : createPostSendHandler({
    board,
    onSent: ({ postId, title, at }) => {
      if (!writeConfirmedPublishedPost(input.workLog, { postId, at })) {
        input.log?.('warn', 'post-send-record-failed', { postId })
      }
      try {
        appendSendStreamLineOf({ title })
      } catch (error) {
        input.log?.('warn', 'post-send-stream-failed', {
          postId, message: error instanceof Error ? error.message : String(error)
        })
      }
      const post = board.getPost(postId)
      const workLogTarget = (() => {
        let groupName = ''
        let roomId = ''
        try {
          const items = input.workLog.detail(postId).items
          for (const item of [...items].reverse()) {
            const ref = item.detailRef as Record<string, unknown> | undefined
            if (groupName === '' && typeof ref?.groupName === 'string' && !isPlaceholderPostGroupName(ref.groupName)) {
              groupName = ref.groupName.trim()
            }
            if (roomId === '' && typeof ref?.roomId === 'string' && ref.roomId.trim() !== '') {
              roomId = ref.roomId.trim()
            }
            if (groupName !== '' && roomId !== '') break
          }
        } catch { /* 记录读不到时仍走发帖行群名 */ }
        return { groupName, roomId }
      })()
      const readRoomNames = async (): Promise<Record<string, string>> => {
        const rooms = groupTaskRooms()
        if (rooms === undefined) return {}
        try {
          const state = await rooms.readState()
          if (!state.ok) return {}
          const raw = state.value as Record<string, unknown> | undefined
          const list = Array.isArray(raw?.rooms) ? raw.rooms : []
          const out: Record<string, string> = {}
          for (const entry of list) {
            if (typeof entry !== 'object' || entry === null) continue
            const record = entry as Record<string, unknown>
            if (typeof record.id === 'string' && typeof record.name === 'string' && record.name.trim() !== '') {
              out[record.id] = record.name
            }
          }
          return out
        } catch { return {} }
      }
      void (async () => {
        const roomNames = await readRoomNames()
        const target = dissolveGroupTargetOf({
          boardGroupName: post?.groupName ?? groupNameOfPostId(postId),
          boardRoomId: post?.groupRoomId,
          workLogGroupName: workLogTarget.groupName,
          workLogRoomId: workLogTarget.roomId,
          roomNameOf: (roomId) => roomNames[roomId]
        })
        if (target.groupName === '') {
          input.log?.('info', 'post-group-dissolve-skipped', {
            workKey: postId,
            reason: target.placeholder ? 'placeholder-group-name' : 'no-group-name'
          })
          return
        }
        if (board !== undefined && post !== null && post !== undefined && post.groupName !== target.groupName) {
          try {
            board.setGroupName(postId, target.groupName)
          } catch (error) {
            input.log?.('warn', 'post-group-name-update-failed', {
              postId, message: error instanceof Error ? error.message : String(error)
            })
          }
        }
        await runPostGroupDissolve({
          workKey: postId, groupName: target.groupName,
          ...(input.askOtherBot === undefined ? {} : { askOther: input.askOtherBot }),
          probeRoom: async (name) => {
            const rooms = groupTaskRooms()
            if (rooms === undefined) return undefined
            try {
              const result = await rooms.roomIdByName(name)
              if (!result.ok) return undefined
              return result.value !== null
            } catch { return undefined }
          },
          ...(input.log === undefined ? {} : { log: input.log })
        })
      })()
    },
    ...(input.log === undefined ? {} : { log: input.log })
  }))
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
  setPersistedPostStateLookup(board === undefined ? undefined : (workKey) => board.getPost(workKey)?.state)
  // 巳蛇自己发成功后，工具调这里写三表（谁发谁记账）；失败/无通道的四值与小票逻辑归 helper。
  setPublishChannelPostRecordHook(board === undefined ? null : createPublishChannelPostRecordHook({
    board, workLog: input.workLog, ...(input.log === undefined ? {} : { log: input.log })
  }))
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
  setCandidateToolPort(board === undefined ? undefined : createCandidateToolPort({
    ...board,
    ...(input.notifyCandidateHighScore === undefined ? {} : { notifyCandidateHighScore: input.notifyCandidateHighScore })
  }))
  // 候选初读/到期作业端口（@platform/jobs）：写/判定/重试成功后 enqueueManual；不另造定时器。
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
        claimNextGates: (sessionIds) => board.claimNextPendingGates(sessionIds),
        failGate: (failure) => board.failGateCandidate(failure),
        sweepGateTimeouts: (timeoutMs) => board.sweepTimedOutGates(timeoutMs),
        expireCandidates: () => board.expireCandidates().expired,
        pendingScoreCandidates: (limit, maxChars) => board.pendingScoreCandidates(limit, maxChars),
        hasUnscoredCandidates: () => board.hasUnscoredCandidates(),
        activeScoreBatch: () => board.activeScoreBatch(),
        createScoreBatch: (value) => board.createScoreBatch(value),
        discardScoreBatch: (batchId) => board.discardScoreBatch(batchId),
        enqueueScore: async () => { await input.jobRuntime!.enqueueManual(WE_MEDIA_CANDIDATE_SCORE_JOB) },
        expireScoreBatches: () => board.expireScoreBatches(),
        pendingTimelinessCandidates: (limit, maxChars) => board.pendingTimelinessCandidates(limit, maxChars),
        hasPendingTimelinessCandidates: () => board.hasPendingTimelinessCandidates(),
        activeTimelinessBatch: () => board.activeTimelinessBatch(),
        createTimelinessBatch: (value) => board.createTimelinessBatch(value),
        discardTimelinessBatch: (batchId) => board.discardTimelinessBatch(batchId),
        enqueueTimeliness: async () => { await input.jobRuntime!.enqueueManual(WE_MEDIA_CANDIDATE_TIMELINESS_JOB) },
        hasPoolOverCap: () => board.hasPoolOverCap(),
        poolTrimPlan: (context) => board.poolTrimPlan(context),
        applyPoolTrim: (plan) => board.applyPoolTrim(plan),
        poolTrimBackupDir: () => join(input.dataDir, '..', '..', 'logs'),
        ...(input.log === undefined ? {} : { log: input.log })
      })
  if (board !== undefined && input.jobRuntime !== undefined) {
    // §9.37.3 启动一次：有待评/待复评且无活跃批才入队；无 pending 不运行。
    requestCandidateScore()
    requestCandidateTimeliness()
    syncCandidatePoolTrimSchedule(board.hasPoolOverCap())
  }
  // 候选图片/链接读取端口：图片落 we-media 专属的 contentAddressedBlobs 目录；链接走平台 publicPageReader。
  setCandidateMediaPort(board === undefined
    ? undefined
    : createCandidateMediaPort({ dataDir: input.dataDir }))
  // #85 旧热点候选补证备份目录：与发帖库同一 dataDir；库打不开时不写备份、不补证。
  setHotTopicProofBackfillDataDir(board === undefined ? undefined : input.dataDir)
}
