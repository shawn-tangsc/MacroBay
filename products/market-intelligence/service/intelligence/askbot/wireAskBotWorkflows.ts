import type { AskBotWorkflow } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'
import { setPostGenerationProgressReader, setPostGenerationRunner } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'

import type { WorkLogStore } from '../store/workLogStore'
import { createPostGenerationRunner } from './postGenerationWorkflow'
import { closeRestartOrphanedPostOrders } from './postGenerationRestartSweep'
import { wireSubmitDeliveryPorts } from './submitDeliveryPorts'
import { wirePostGenerationFallbackFinish } from './postGenerationFallbackFinish'
import { wireNewsWorkflow } from './wireNewsWorkflow'
import { wirePostBoard } from './wirePostBoard'
import { wirePostRevise } from './wirePostRevise'
import { wakeBypassBotByName } from '@platform/desktop/main/bypassEmbed/bypassEmbedWakeBot'
import { CHANNEL_BOT_NAME } from '@platform/desktop/main/bypassEmbed/bypassEmbedDsBotNames'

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
  /**
   * 续单改稿（2026-12-15 用户拍 C）：「祖师爷拿来的反馈丢进群后，要还给祖师爷」。
   * 审过写第 N+1 版后**不往频道推**：平台只叫醒祖师爷，把单号与改后全文交给它，
   * 由它调 `publish_revision` 发回频道（署名是它）。叫醒失败只留痕，不假装交过。
   */
  wirePostRevise({
    workLog: input.workLog,
    handoffRevision: async ({ workKey, version, title, body }) => {
      const text = [
        `改版已过审：第 ${String(version)} 版（单号 ${workKey}）。`,
        `改后标题：${title}`,
        `改后正文：\n${body}`,
        '请调 `publish_revision({ workKey })` 发到读者频道；发完回一句「已发」即可，**不要把改后正文再贴一遍**（频道里只该有一条改版）。'
      ].join('\n')
      const outcome = await wakeBypassBotByName({ botName: CHANNEL_BOT_NAME, text, idempotencyKey: `revision-wake:${workKey}:v${String(version)}` })
      if (!outcome.ok) input.log?.('warn', 'post-revise-wake-failed', { reason: outcome.code })
      else input.log?.('info', 'post-revise-wake-sent', { workKey, version })
    },
    ...(input.log === undefined ? {} : { log: input.log })
  })
  wireNewsWorkflow({
    register: input.register,
    dataDir: input.dataDir,
    ...(input.log === undefined ? {} : { log: input.log })
  })
}
