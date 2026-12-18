import type { AskBotWorkflow } from '@platform/ai/agent/capabilities/askBot'
import { setPostGenerationProgressReader, setPostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'

import type { WorkLogStore } from '../store/workLogStore'
import { createPostGenerationRunner } from './postGenerationWorkflow'
import { closeRestartOrphanedPostOrders } from '@capabilities/we-media'
import { wireSubmitDeliveryPorts } from './submitDeliveryPorts'
import { wirePostGenerationFallbackFinish } from '@capabilities/we-media'
import { wireNewsWorkflow } from './wireNewsWorkflow'
import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../../../contracts/notificationEventKeys'
import { type PostNotificationDraft } from '@capabilities/we-media'
import { registerPostCapabilityWiring } from './postNewsReadAdapter'
import { wirePostBoard } from './wirePostBoard'
import { wirePostRevise } from './wirePostRevise'
import {
  REVISION_WAKE_PENDING,
  resumePendingRevisionWakes,
  setRevisionWakeState,
  wakeRevisionOf
} from '@capabilities/we-media'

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
  /** 推手机（生成帖子与兜底收口用）：不传就只写记录、不推——不假装推过。 */
  submitNotification?: (request: import('@platform/notifications/contracts/notificationSubmitContracts').NotificationSubmitRequest) => Promise<unknown>
  /** @deprecated 旧发帖工作流专用；2026-12-15 旧链删除后不再使用，只为不改调用点而保留（别再用）。 */
  registerTaskGroup?: (input: Readonly<Record<string, unknown>>) => void
  /** @deprecated 同上：旧链的任务群登记用它建注册表，现在没有调用方。 */
  database?: import('node:sqlite').DatabaseSync
}>): void {
  // 能力包不 import 产品：角色显示名与新闻读口在装配期送进去（2026-12-18 W2b）。
  registerPostCapabilityWiring()
  /** 提交口：能力包给内容，事件 id 与生产者 id 在这里补齐（同一份产品键表）。 */
  const submitRaw = input.submitNotification
  const submitNotification = submitRaw === undefined
    ? undefined
    : (draft: PostNotificationDraft) => submitRaw({
        ...draft,
        eventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.postGenerationResult,
        producerId: 'market-intelligence'
      })
  /**
   * 推送事件 id 与生产者 id **留在这里**：静态门禁只扫 platform/ 与 products/，
   * 能力包只产出内容（`PostNotificationDraft`），提交口由产品补这两个字段。
   */
  /**
   * 发帖台那台机器（帖子库、发布记账、死账只读口、写终态端口、殿详情只读口）照旧接上。
   * **旧发帖工作流（`workflow=post`）已在 2026-12-15 按用户要求删除**：那条路已被
   * `generate_post` → 群任务（`postgen`）取代；这里只留与它无关的记账与读口。
   */
  wirePostBoard({
    workLog: input.workLog,
    dataDir: input.dataDir,
    ...(input.log === undefined ? {} : { log: input.log })
  })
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
  /**
   * 重启丢单（2026-12-14 真机）：上一进程没跑完的 postgen 单在启动时**明白地**收口成失败
   * （「应用重启，单没走完」），不留一片「进行中」的假象；payload 全部继承，之后带群名上报仍可兜底收口。
   */
  closeRestartOrphanedPostOrders({
    workLog: input.workLog,
    now: () => Date.now(),
    ...(input.log === undefined ? {} : { log: (event: string, fields?: Record<string, unknown>) => input.log?.('info', event, fields) })
  })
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
        outcome = await wakeRevisionOf(wakeInput)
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

  wireNewsWorkflow({
    register: input.register,
    dataDir: input.dataDir,
    ...(input.log === undefined ? {} : { log: input.log })
  })
}
