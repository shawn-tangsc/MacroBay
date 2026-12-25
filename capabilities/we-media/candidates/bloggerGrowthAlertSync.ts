import type { JobContext } from '@platform/jobs'
import type { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'

import type { PostCandidateSourceReadPort } from '../contracts/candidateSourcePort'
import {
  type BloggerGrowthAlertCandidate,
  type BloggerGrowthAlertRecord
} from '../store/candidateGrowthAlert'
import { currentCandidateToolPort } from './candidateToolPorts'
import { BLOGGER_GROWTH_ALERT_MAX_AGE_MS, wakeBloggerGrowthAlert } from './bloggerGrowthAlertWake'

type JobLog = Pick<JobContext, 'log'>

export type BloggerGrowthAlertSyncDeps = Readonly<{
  nowMs: number
  wake?: typeof wakeDshBotByName
  findCandidate?: (sourceRef: string) => BloggerGrowthAlertCandidate | undefined
  hasAlert?: (postKey: string) => boolean
  recordAlert?: (input: BloggerGrowthAlertRecord) => boolean
  pruneAlerts?: (nowMs: number) => number
}>

/**
 * r55 §6.3/§6.4：博主帖高增速提醒的 we-media 消费（ware 在 `syncBlogger` 之后、复用 5 分钟作业）。
 * 只读 alert → 查已有候选（`sourceRef=x-post:<postId>`，不新建）→ 查自有 7 天账本（同帖只唤醒一次）
 * → `wakeDshBotByName` 叫醒巳蛇；成功写账本，失败不写（下轮重试至 6h）；不改候选/lead/价值/评分。
 */
export async function syncBloggerGrowthAlerts(
  port: PostCandidateSourceReadPort,
  log: JobLog['log'],
  deps: BloggerGrowthAlertSyncDeps
): Promise<void> {
  const tool = currentCandidateToolPort()
  const prune = deps.pruneAlerts ?? ((nowMs: number) => tool?.pruneBloggerGrowthAlerts(nowMs) ?? 0)
  try {
    prune(deps.nowMs)
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: blogger growth alert prune failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
  }
  const reader = port.readBloggerGrowthAlerts
  if (typeof reader !== 'function') {
    await log({
      level: 'warn',
      message: 'candidate source: blogger growth alerts unavailable',
      metadata: { reason: 'not-wired' }
    })
    return
  }
  let view: Awaited<ReturnType<NonNullable<PostCandidateSourceReadPort['readBloggerGrowthAlerts']>>>
  try {
    // 只取 6h 窗内的 triggered（intelligence 账本保留 30 天）；已提醒过的旧行不反复刷过期日志。
    view = await reader({ channel: 'we-media', since: new Date(deps.nowMs - BLOGGER_GROWTH_ALERT_MAX_AGE_MS).toISOString() })
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: blogger growth alerts read failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  if (view.state === 'unavailable') {
    await log({
      level: 'warn',
      message: 'candidate source: blogger growth alerts unavailable',
      metadata: { reason: view.reason }
    })
    return
  }
  const findCandidate = deps.findCandidate ?? ((sourceRef: string) => tool?.findBloggerGrowthAlertCandidate(sourceRef))
  const hasAlert = deps.hasAlert ?? ((postKey: string) => tool?.hasBloggerGrowthAlert(postKey) ?? false)
  const recordAlert = deps.recordAlert ?? ((record: BloggerGrowthAlertRecord) => tool?.recordBloggerGrowthAlert(record) ?? false)
  for (const alert of view.alerts) {
    try {
      // 已提醒过的帖子直接跳过（即使台账里有旧行且已过期，也不反复打过期日志）。
      if (hasAlert(alert.postKey)) continue
      const postedMs = Date.parse(alert.postedAt)
      if (!Number.isFinite(postedMs)) {
        await log({
          level: 'warn',
          message: 'candidate source: blogger growth alert postedAt invalid, skipped',
          metadata: { postKey: alert.postKey, postId: alert.postId }
        })
        continue
      }
      if (deps.nowMs - postedMs > BLOGGER_GROWTH_ALERT_MAX_AGE_MS) {
        await log({
          level: 'info',
          message: 'candidate source: blogger growth alert expired, skipped',
          metadata: { postKey: alert.postKey, postId: alert.postId }
        })
        continue
      }
      const sourceRef = alert.postKey.startsWith('x-post:') ? alert.postKey : `x-post:${alert.postId}`
      const candidate = findCandidate(sourceRef)
      if (candidate === undefined) {
        // 候选不存在不新建：等候选同步补齐后、仍在 6h 内时下一轮再处理。
        await log({
          level: 'warn',
          message: 'candidate source: blogger growth alert candidate missing, skipped',
          metadata: { postKey: alert.postKey, postId: alert.postId }
        })
        continue
      }
      const outcome = await wakeBloggerGrowthAlert({
        alert,
        candidate,
        nowMs: deps.nowMs,
        ...(deps.wake === undefined ? {} : { wake: deps.wake })
      })
      if (!outcome.ok) {
        await log({
          level: 'warn',
          message: 'candidate source: blogger growth alert wake failed',
          metadata: {
            postKey: alert.postKey, postId: alert.postId, candidateId: candidate.id,
            code: outcome.code ?? 'unknown'
          }
        })
        continue
      }
      const recorded = recordAlert({
        postKey: alert.postKey,
        candidateId: candidate.id,
        speedPerHour: alert.speedPerHour,
        alertedAt: deps.nowMs,
        createdAt: deps.nowMs
      })
      await log({
        level: 'info',
        message: 'candidate source: blogger growth alert woke snake',
        metadata: {
          postKey: alert.postKey, postId: alert.postId, candidateId: candidate.id,
          status: candidate.status, speedPerHour: alert.speedPerHour, recorded
        }
      })
    } catch (error) {
      // 单条消费失败只 warn，不中断该轮其它提醒，也不拖垮后面的 syncNews。
      await log({
        level: 'warn',
        message: 'candidate source: blogger growth alert item failed, skipped',
        metadata: { postKey: alert.postKey, message: error instanceof Error ? error.message : String(error) }
      })
    }
  }
}
