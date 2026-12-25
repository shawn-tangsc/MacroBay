/**
 * 收口的**唯一决策处**（用户 2026-12-14：「群里判断结束，应该要上报呀」）。
 *
 * 顺序（先上报，后兜底）：
 * ```
 * ① 群里的人上报了结束（report_finished）→ 按它收口，来源记 reported；
 * ② 没上报 → 业务自动判（回执／稿齐／驳回），来源记 auto——这是兜底，不是主路径。
 * ```
 * 两种情况都留一行 `post-generation-reported-finished`，核对时能分清是谁判的。
 */
import type { GroupTaskFinish, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { reportedFinishOf } from '@platform/ai/agent/capabilities/postGeneration'

import { businessFinishOf } from './postGenerationDelivery'
import type { PostGenerationMaterial } from '@capabilities/we-media'
import { postGenerationBodyOf, postGenerationTitleOf } from '@capabilities/we-media'

export type FinishInput = Readonly<{
  run: GroupTaskRun
  final: Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>
  settled: Readonly<{ settled: boolean; giveUp?: boolean }> | undefined
  hasReceipt: boolean
  material: PostGenerationMaterial
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>

/**
 * 跑完之后写「终态那一版」用的结论（2026-12-14 真机：上报 succeeded，随后又被重算的自动判据写成 failed）。
 *
 * 规则一句话：**收口那一刻给的结论是事实，事后的自动判据不许改写它**；只有运行时早退、
 * 根本没走到收口（`settled` 为 undefined）时，才用自动判据。
 */
export function finalAfterRunOf(input: Readonly<{
  settled: GroupTaskFinish | undefined
  auto: Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>
}>): Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }> {
  if (input.settled === undefined) return input.auto
  return { status: input.settled.status, summary: input.settled.detail }
}

export function finishOf(input: FinishInput): GroupTaskFinish | undefined {
  const reported = reportedFinishOf(input.run.workKey)
  if (reported !== undefined) {
    // 推送内容与「上报」合并（用户 2026-12-14）：成稿早在记录里，不要再让它重贴一遍正文。
    const title = postGenerationTitleOf(input.run)
    const body = postGenerationBodyOf(input.run, { delivered: true, failureDetail: reported.detail })
    const explicit = reported.post
    const explicitBody = explicit?.body.trim() ?? ''
    const pushTitle = explicitBody !== '' ? (explicit!.title.trim() === '' ? title : explicit!.title) : title
    const pushBody = explicitBody !== '' ? explicit!.body : body
    const hasDraft = explicitBody !== '' || (title.trim() !== '' && body.trim() !== '')
    // §9.23 已发布（回执/发布结局/发帖库）时终态必须是 succeeded，不因 steps 被清空/无成稿判 failed，也绝不推失败通知。
    if (input.hasReceipt) {
      // 无稿时不带占位推送（不造「已发布」正文）；有稿才带 push 内容。
      const push = hasDraft ? { title: pushTitle, body: pushBody } : undefined
      if (reported.status !== 'succeeded') {
        input.log?.('info', 'post-generation-reported-finished', { source: 'reported', status: 'succeeded', fromStatus: reported.status, published: true })
        return { status: 'succeeded', detail: '已发布，按发布结果收口', ...(push === undefined ? {} : { push }) }
      }
      input.log?.('info', 'post-generation-reported-finished', { source: 'reported', status: 'succeeded', ...(hasDraft ? { pushSource: 'record' } : { pushSource: 'none', published: true }) })
      return { status: 'succeeded', detail: reported.detail, ...(push === undefined ? {} : { push }) }
    }
    if (reported.status === 'succeeded' && !hasDraft) {
      // 上报成功却没有成稿（且未发布）：按失败收口，别推一条空稿。
      input.log?.('warn', 'post-generation-reported-finished', { source: 'reported', status: 'succeeded', pushSource: 'none', problem: 'no-post' })
      // 2026-12-15 口径（与 0ee0bfde8 同）：没有定稿标题就空着，不拿素材/新闻原标题当失败通知的对象。
      return { status: 'failed', detail: '上报成功但没有成稿', push: { title: title.trim(), body: '上报成功但没有成稿' } }
    }
    /**
     * 上报方自己写好的成品优先（用户 2026-12-14）：它就是最终稿，逐字发出去，不再拿记录里的旧版。
     * 记一行日志写清「内容来源=explicit」，回查时能分清是谁定的稿。
     */
    if (explicit !== undefined && explicitBody !== '') {
      input.log?.('info', 'post-generation-reported-finished', { source: 'reported', status: reported.status, pushSource: 'explicit' })
      return {
        status: reported.status,
        detail: reported.detail,
        push: { title: pushTitle, body: pushBody }
      }
    }
    const pushSource = reported.status === 'succeeded' ? 'record' : 'detail'
    input.log?.('info', 'post-generation-reported-finished', { source: 'reported', status: reported.status, pushSource })
    return {
      status: reported.status,
      detail: reported.detail,
      push: reported.status === 'succeeded'
        ? { title, body }
        : { title, body: reported.detail }
    }
  }
  input.log?.('info', 'post-generation-reported-finished', { source: 'auto', pushSource: 'record' })
  return businessFinishOf({
    run: input.run,
    final: input.final,
    settled: input.settled,
    hasReceipt: input.hasReceipt,
    material: input.material
  })
}
