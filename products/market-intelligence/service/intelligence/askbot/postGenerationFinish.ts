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
import type { GroupTaskFinish, GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'
import { reportedFinishOf } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationFinishReports'

import { businessFinishOf } from './postGenerationDelivery'
import type { PostGenerationMaterial } from './postGenerationMaterial'
import { postGenerationBodyOf, postGenerationTitleOf } from './postGenerationNotifier'

export type FinishInput = Readonly<{
  run: GroupTaskRun
  final: Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>
  settled: Readonly<{ settled: boolean; giveUp?: boolean }> | undefined
  hasReceipt: boolean
  material: PostGenerationMaterial
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>

export function finishOf(input: FinishInput): GroupTaskFinish | undefined {
  const reported = reportedFinishOf(input.run.workKey)
  if (reported !== undefined) {
    input.log?.('info', 'post-generation-reported-finished', { source: 'reported', status: reported.status })
    return {
      status: reported.status,
      detail: reported.detail,
      push: reported.push ?? {
        title: postGenerationTitleOf(input.run, input.material),
        body: postGenerationBodyOf(input.run, { delivered: reported.status === 'succeeded', failureDetail: reported.detail })
      }
    }
  }
  input.log?.('info', 'post-generation-reported-finished', { source: 'auto' })
  return businessFinishOf({
    run: input.run,
    final: input.final,
    settled: input.settled,
    hasReceipt: input.hasReceipt,
    material: input.material
  })
}
