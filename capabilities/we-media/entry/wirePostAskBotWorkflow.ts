import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import type { JobRuntime } from '@platform/jobs'
import { setPostGenerationProgressReader, setPostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'

import { registerPostCapabilityWiring } from './registerPostCapabilityWiring'
import { recentPublishedFromDataDir } from '../store/recentPublished'
import { settleOrphanedCandidateOrders } from '../candidates/candidateToolPorts'
import { wirePostBoard } from './wirePostBoard'
import { wirePostRevise } from './wirePostRevise'
import { wireSubmitDeliveryPorts } from './submitDeliveryPorts'
import { wirePostGenerationFallbackFinish } from '../workflow/postGenerationFallbackFinish'
import { createPostGenerationRunner } from '../workflow/postGenerationWorkflow'
import { closeRestartOrphanedPostOrders } from '../workflow/postGenerationRestartSweep'
import type { PostNotificationDraft } from '../workflow/postGenerationNotifier'
import { pushCorrectionReadyOnStartup } from '../workflow/postGenerationReadyPushStartup'
import type { PostNewsReadPort } from '../contracts/newsPort'
import {
  REVISION_WAKE_PENDING,
  resumePendingRevisionWakes,
  setRevisionWakeState,
  wakeRevisionOf
} from '../workflow/postGenerationRevisionWake'
import { WE_MEDIA_NOTIFICATION_EVENT_IDS, WE_MEDIA_PRODUCT_ID } from '../contracts/weMediaIdentity'
import type { CandidateHighScoreNotificationDraft } from '../notifications/candidateHighScoreNotice'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/**
 * 发帖线（`post`）的装配（2026-12-21 从产品 `askbot/wireAskBotWorkflows.ts` 迁入）。
 *
 * 只接发帖能力自己的机器：帖子库/发布记账、进度读口、重启丢单收口、显式提交口、
 * 兜底收口、生成 runner、续单改稿。新闻链的注册归 `@capabilities/intelligence` 的
 * `wireNewsWorkflow`，由产品装配单独调用。
 */
export function wirePostAskBotWorkflow(input: Readonly<{
  workLog: Pick<WorkLogStoreCore, 'appendWorkLog' | 'detail' | 'list' | 'statusSummary'>
  dataDir: string
  jobRuntime?: JobRuntime
  log?: LogFn
  /** 推手机（生成帖子与兜底收口用）：不传就只写记录、不推——不假装推过。 */
  submitNotification?: (request: import('@platform/notifications/contracts/notificationSubmitContracts').NotificationSubmitRequest) => Promise<unknown>
  /** 新闻读口（经统一 `ports.readPorts.get('intelligence')` 取得；不传则读不到，不编素材）。 */
  newsReadPort?: PostNewsReadPort
  askOtherBot?: (goal: { botName: string; goal: string }) => Promise<import('@platform/ai/agent/capabilities/askBot').AskOtherResult>
}>): void {
  registerPostCapabilityWiring(input.newsReadPort)
  /** 提交口：能力包给内容，事件 id 与生产者 id 在这里补齐（与产品通知目录同值）。 */
  const submitRaw = input.submitNotification
  const submitNotification = submitRaw === undefined
    ? undefined
    : (draft: PostNotificationDraft) => submitRaw({
        ...draft,
        eventTypeId: WE_MEDIA_NOTIFICATION_EVENT_IDS.postGenerationResult,
        producerId: WE_MEDIA_PRODUCT_ID
      })
  const submitCandidateHighScore = submitRaw === undefined
    ? undefined
    : (draft: CandidateHighScoreNotificationDraft) => submitRaw({
        ...draft,
        eventTypeId: WE_MEDIA_NOTIFICATION_EVENT_IDS.candidateHighScore,
        producerId: WE_MEDIA_PRODUCT_ID
      })
  /**
   * 发帖台那台机器（帖子库、发布记账、死账只读口、写终态端口、殿详情只读口）照旧接上。
   * **旧发帖工作流（`workflow=post`）已在 2026-12-15 按用户要求删除**：那条路已被
   * `generate_post` → 群任务（`postgen`）取代；这里只留与它无关的记账与读口。
   */
  wirePostBoard({
    workLog: input.workLog,
    dataDir: input.dataDir,
    ...(input.jobRuntime === undefined ? {} : { jobRuntime: input.jobRuntime }),
    ...(input.log === undefined ? {} : { log: input.log }),
    ...(input.askOtherBot === undefined ? {} : { askOtherBot: input.askOtherBot }),
    ...(submitCandidateHighScore === undefined ? {} : { notifyCandidateHighScore: submitCandidateHighScore })
  })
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
  /**
   * 重启丢单（2026-12-14 真机）：上一进程没跑完的 postgen 单在启动时**明白地**收口成失败
   * （「应用重启，单没走完」），不留一片「进行中」的假象；payload 全部继承，之后带群名上报仍可兜底收口。
   */
  const orphanResult = closeRestartOrphanedPostOrders({
    workLog: input.workLog,
    now: () => Date.now(),
    ...(input.log === undefined ? {} : { log: (event: string, fields?: Record<string, unknown>) => input.log?.('info', event, fields) })
  })
  // 重启孤儿：工作记录收口的同时，把在编行移出 drafting 并把 picked 候选按当前有效期回 pooled/expired。
  settleOrphanedCandidateOrders([...orphanResult.closed, ...orphanResult.failed])
  // 显式提交通道（2026-12-14）：11 个标记与留痕字段表的语义在这里注册一次，平台工具只留通道。
  wireSubmitDeliveryPorts()
  // 兜底收口（用户 2026-12-14）：业务侧没上报、平台查不到这单时，小道童可代报一次——记录由这里写。
  wirePostGenerationFallbackFinish(
    input.workLog,
    ...(submitNotification === undefined ? [] : [submitNotification]),
    (event: string, fields?: Record<string, unknown>) => input.log?.('info', event, fields)
  )
  setPostGenerationRunner(createPostGenerationRunner({
    workLog: input.workLog,
    dataDir: input.dataDir,
    recentPublished: (limit) => recentPublishedFromDataDir(input.dataDir, limit, input.log),
    ...(input.log === undefined ? {} : { log: input.log }),
    // 推手机：同一套通知入口（namespace='test'），没传就只写记录。
    ...(submitNotification === undefined ? {} : { submitNotification })
  }))
  /**
   * 续单改稿（2026-12-15 用户拍 C）：「祖师爷拿来的反馈丢进群后，要还给祖师爷」。
   * 审过写第 N+1 版后**不往频道推**：平台只叫醒祖师爷，把单号与改后全文交给它，
   * 由它调 `publish_revision` 发回频道（署名是它）。叫醒失败只留痕，不假装交过。
   */
  wirePostRevise({
    workLog: input.workLog,
    handoffRevision: async ({ workKey, version, title, body }) => {
      const wakeInput = { workKey, version, title, body }
      let outcome: Readonly<{ ok: true }> | Readonly<{ ok: false; code: string }>
      try {
        outcome = await wakeRevisionOf(wakeInput, {
          ...(input.log === undefined ? {} : {
            log: (event, fields) => input.log?.(fields.state === 'not-started' ? 'warn' : 'info', event, fields)
          })
        })
      } catch (error) {
        outcome = { ok: false, code: error instanceof Error ? error.message : String(error) }
      }
      if (outcome.ok) {
        input.log?.('info', 'post-revise-wake-sent', { workKey, version })
        return
      }
      // 一次失败不再哑掉（2026-12-15 真机 bot/unavailable）：留具名状态，应用启动时补叫醒这一次。
      input.log?.('warn', 'post-revise-wake-failed', { workKey, version, reason: outcome.code })
      try {
        setRevisionWakeState(input.workLog, wakeInput, REVISION_WAKE_PENDING, outcome.code)
        input.log?.('warn', 'post-revise-wake-pending', { workKey, version, reason: outcome.code })
      } catch (error) {
        input.log?.('warn', 'post-revise-wake-pending-unwritable', {
          workKey, version, message: error instanceof Error ? error.message : String(error)
        })
      }
    },
    ...(input.log === undefined ? {} : { log: input.log })
  })
  /**
   * 上一个进程里没叫醒成的改版（`payload.revise.wake='pending'`）：启动时按同一个幂等键再叫一次。
   * 不阻塞启动、失败了只记日志（下次启动再试），绝不改成「平台自己往频道推」。
   */
  void resumePendingRevisionWakes({
    store: input.workLog,
    ...(input.log === undefined ? {} : {
      log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => input.log?.(level, event, fields)
    })
  }).catch((error: unknown) => {
    input.log?.('warn', 'post-revise-wake-resume-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
  })
  /**
   * §9.51.5 一次性启动补推：只补 Form A 修复过（correction.kind='finish-snapshot-missing-final'）
   * 且尚无 readyPush 的 postgen 记录；普通 ready/已发布不推。失败只记日志、不阻断启动。
   */
  void pushCorrectionReadyOnStartup({
    workLog: input.workLog,
    ...(submitNotification === undefined ? {} : { push: submitNotification }),
    ...(input.log === undefined ? {} : { log: (level, event, fields) => input.log?.(level, event, fields) })
  }).catch((error: unknown) => {
    input.log?.('warn', 'post-ready-push-correction-startup-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
  })
}
