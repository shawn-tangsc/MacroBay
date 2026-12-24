/**
 * 跑完之后的**收尾**（从 `postGenerationWorkflow.ts` 抽出：那个文件贴着 500 行门禁）。
 *
 * 两件事，顺序固定：
 * ```
 * ① 驳回时在群里说一句「不写：<原因>」（读者要有回音，原因用巳蛇原话不改写），不推稿；
 * ② 记「送达状态」那一版：推送已在收口时发过，这里只记账（成功也写——「没有」与「拿不到」必须分开）；
 *    运行时早退（建群/点名就失败）没走到收口时，业务在这里补推一条，仍只推一次。
 * ```
 * 终态的**结论来自收口那一刻**（`finalAfterRunOf`），这一版只补 delivery，不改结论
 * （2026-12-14 真机：上报 succeeded 被重算成 failed）。
 */
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { postGenerationNotificationOf } from './postGenerationNotifier'
import type { PostGenerationMaterial } from './postGenerationMaterial'
import { deliveryPayloadOf } from './postGenerationRunFields'
import { publishFinalAtRunEndOf } from './postGenerationPublishAtFinish'
import { wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'

type Final = Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>

export async function recordAfterRunOf(input: Readonly<{
  run: GroupTaskRun
  final: Final
  /** 收口时那次推送的结果（没走到收口时是 undefined）。 */
  pushState: Readonly<Record<string, unknown>> | undefined
  material: PostGenerationMaterial
  /** 驳回时群里那句「不写：<原因>」（巳蛇原话，不改写）。 */
  refusalText: string
  /** 写下一版记录（运行时的同一条 append）。 */
  append: (run: GroupTaskRun, revision: number, status: Final['status'], object: string, extra?: Readonly<Record<string, unknown>>) => void
  /** 这一单的对象句（记录行用）。 */
  objectOf: (run: GroupTaskRun) => string
  lastRevision: number
  pushNotification?: (request: ReturnType<typeof postGenerationNotificationOf>) => Promise<unknown>
  postMessage?: (input: Readonly<{ sessionId: string; text: string }>) => Promise<unknown>
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): Promise<Final> {
  const { run } = input
  /**
   * 运行时 `complete` 收口不经过 push 回调（§9.15）：收口前同样先兜底发布；发布失败把结论改判 failed。
   * finishWithOf 那条路已在 push 回调里做过，pushState 有值就不重复。
   */
  const final = input.pushState === undefined
    ? await publishFinalAtRunEndOf({ final: input.final, run, ...(input.log === undefined ? {} : { log: input.log }) })
    : input.final
  // 发布兜底改判 failed 时，最终版 payload 的 ok/detail 跟着改判后的结论（run 是 push 前冻结的旧结论）。
  const recordedRun = final.status === 'failed' && run.ok ? { ...run, ok: false, detail: final.summary } : run
  // ① 驳回：群里立刻回一句，不推稿。
  if (final.status === 'refused' && run.roomId !== '' && input.postMessage !== undefined) {
    await input.postMessage({ sessionId: run.roomId, text: input.refusalText })
  }
  // ② 送达状态：成功也要写；推送已在收口时发过，这里只记账。
  const markDelivery = (delivery: Readonly<{ state: string; at?: string; reason?: string }>): void => {
    input.append(recordedRun, input.lastRevision + 1, final.status, input.objectOf(run), { delivery: deliveryPayloadOf(delivery) })
  }
  const recordDelivery = run.steps.length > 0
  // 成功且稿已经发布（主路径或收口兜底）→ 结束通知跳过（不重复发）；记录照记「已发出」。
  if (final.status === 'succeeded' && wasPostPublishedOf(run.workKey)) {
    if (recordDelivery) markDelivery({ state: 'sent', reason: 'already-published', at: new Date().toISOString() })
    return final
  }
  if (input.pushState !== undefined) {
    if (recordDelivery) markDelivery({ ...input.pushState, state: typeof input.pushState.state === 'string' ? input.pushState.state : 'none' })
    return final
  }
  if (input.pushNotification === undefined || run.workKey === '') {
    if (recordDelivery) markDelivery({ state: 'none', reason: 'no-channel' })
    return final
  }
  try {
    await input.pushNotification(postGenerationNotificationOf({
      run, material: input.material, at: new Date().toISOString(), delivered: false, failureDetail: final.summary
    }))
    if (recordDelivery) markDelivery({ state: 'sent', at: new Date().toISOString() })
  } catch (error) {
    input.log?.('warn', 'post-generation-push-failed', { message: error instanceof Error ? error.message : String(error) })
    if (recordDelivery) markDelivery({ state: 'failed', reason: error instanceof Error ? error.message : String(error), at: new Date().toISOString() })
  }
  return final
}
