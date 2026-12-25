import { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'

import { weMediaLeadRole } from '../agents/roles'
import type { PostCandidateSourceBloggerGrowthAlert } from '../contracts/candidateSourcePort'
import type { BloggerGrowthAlertCandidate } from '../store/candidateGrowthAlert'

export const BLOGGER_GROWTH_ALERT_MAX_AGE_MS = 6 * 60 * 60 * 1_000

function ageTextOf(alert: PostCandidateSourceBloggerGrowthAlert, nowMs: number): string {
  const postedMs = Date.parse(alert.postedAt)
  if (!Number.isFinite(postedMs)) return '发布时刻未记录'
  const minutes = Math.max(0, Math.round((nowMs - postedMs) / 60_000))
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours > 0 ? `${String(hours)} 小时 ${String(rest)} 分` : `${String(rest)} 分钟`
}

/**
 * 高增速提醒唤醒文本（唯一函数）：只给 @handle、postId、候选 id/状态、窗口/年龄档/速度/阈值，
 * 明确「仅提醒，不自动生成、不自动发布，生成需用户手动触发」。
 */
export function bloggerGrowthAlertWakeTextOf(
  alert: PostCandidateSourceBloggerGrowthAlert,
  candidate: BloggerGrowthAlertCandidate,
  nowMs: number
): string {
  return `高增速提醒：@${alert.handle} 的博主帖 ${alert.postKey}（postId=${alert.postId}）发布后约 ${ageTextOf(alert, nowMs)}，`
    + `观测窗口 ${alert.t0ObservedAt} → ${alert.t1ObservedAt}，浏览增量约 ${String(alert.speedPerHour)} 次/小时`
    + `（年龄档 ${alert.ageBand}，阈值档 ≥${String(alert.thresholdPerHour)} 次/小时）。`
    + `该帖已有候选 candidateId=${candidate.id}（状态：${candidate.status}）。`
    + '这是提醒你留意、可自行判断是否蹭流量；仅提醒，不会自动生成、不自动发布，生成仍需用户手动触发；'
    + '候选初读/复核仍按原候选 gate 流程。'
}

export async function wakeBloggerGrowthAlert(input: Readonly<{
  alert: PostCandidateSourceBloggerGrowthAlert
  candidate: BloggerGrowthAlertCandidate
  nowMs: number
  wake?: typeof wakeDshBotByName
}>): Promise<Readonly<{ ok: boolean; code?: string }>> {
  const wake = input.wake ?? wakeDshBotByName
  try {
    const outcome = await wake({
      botName: weMediaLeadRole.title,
      text: bloggerGrowthAlertWakeTextOf(input.alert, input.candidate, input.nowMs),
      idempotencyKey: `we-media.blogger-growth-alert:${input.alert.postId}`
    })
    return outcome.ok ? { ok: true } : { ok: false, code: outcome.code }
  } catch (error) {
    return { ok: false, code: error instanceof Error ? error.message : String(error) }
  }
}
