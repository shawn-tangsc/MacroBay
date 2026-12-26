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
import { reportedFinishOf } from '@platform/ai/agent/capabilities/postGeneration'

import { postFailureFieldsOf } from './postGenerationFailFields'
import { postGenerationNotificationOf } from './postGenerationNotifier'
import type { PostGenerationMaterial } from './postGenerationMaterial'
import { reportedFinishPostOf } from './postGenerationPostOf'
import { deliveryPayloadOf, type DeliveryShape } from './postGenerationRunFields'
import type { ReadyPush } from './postGenerationReadyPush'
import { lastPostPublishOutcomeOf, persistedPostPublishedOf, wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'

type Final = Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>

const failedGroupNotified = new Set<string>()
const FAILED_GROUP_NOTICE_CACHE = 1000

/** 用例用：清空同一进程内的 failed 群说明幂等表。 */
export function forgetFailedGroupNoticesForTest(): void {
  failedGroupNotified.clear()
}

async function notifyFailedGroupOnce(input: Readonly<{
  run: GroupTaskRun
  final: Final
  postMessage?: (input: Readonly<{ sessionId: string; text: string }>) => Promise<unknown>
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): Promise<void> {
  const { run, final } = input
  if (run.roomId === '' || run.workKey === '' || input.postMessage === undefined) return
  if (failedGroupNotified.has(run.workKey)) return
  failedGroupNotified.add(run.workKey)
  if (failedGroupNotified.size > FAILED_GROUP_NOTICE_CACHE) {
    const oldest = failedGroupNotified.values().next().value
    if (oldest !== undefined) failedGroupNotified.delete(oldest)
  }
  const reason = final.summary.trim()
  try {
    await input.postMessage({
      sessionId: run.roomId,
      text: reason === '' ? '本单失败（原因未记录）' : `本单失败：${reason}`
    })
  } catch (error) {
    input.log?.('warn', 'post-generation-fail-group-message-failed', {
      order: run.workKey,
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

export async function recordAfterRunOf(input: Readonly<{
  run: GroupTaskRun
  final: Final
  /** 收口时那次推送的结果（没走到收口时是 undefined）。 */
  pushState: Readonly<Record<string, unknown>> | undefined
  /** §9.34：成稿（ready）收口，不推读者通道、不写 delivery sent。 */
  postReady?: boolean
  /** §9.40：成稿即推手机的结果（只写 payload.readyPush，不写 delivery）。 */
  readyPush?: ReadyPush
  /** complete 路径被暂存的终态版：发布结果确定后由这里写唯一终态版（§9.15）。 */
  terminal?: Readonly<{ revision: number; object: string; summary: string; monitor?: unknown }>
  material: PostGenerationMaterial
  /** 驳回时群里那句「不写：<原因>」（巳蛇原话，不改写）。 */
  refusalText: string
  /** 写下一版记录（运行时的同一条 append）；成稿终态带 `postAuthority:'ready'`（§9.35）。 */
  append: (run: GroupTaskRun, revision: number, status: Final['status'], object: string, extra?: Readonly<Record<string, unknown>>, summary?: string, postAuthority?: 'ready') => void
  /** 这一单的对象句（记录行用）。 */
  objectOf: (run: GroupTaskRun) => string
  lastRevision: number
  pushNotification?: (request: ReturnType<typeof postGenerationNotificationOf>) => Promise<unknown>
  postMessage?: (input: Readonly<{ sessionId: string; text: string }>) => Promise<unknown>
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): Promise<Final> {
  const { run } = input
  const final = input.final
  const reported = reportedFinishOf(run.workKey)
  const fail = final.status === 'failed'
    ? postFailureFieldsOf({ run, summary: final.summary, ...(reported === undefined ? {} : { reported: { status: reported.status } }) })
    : undefined
  const failPatch = fail === undefined ? {} : { fail }
  const explicitPost = reportedFinishPostOf(run, final)
  const explicitPostPatch = explicitPost === undefined
    ? {}
    : { post: { title: explicitPost.title, body: explicitPost.body, source: 'structured' as const } }
  // 发布兜底改判 failed 时，最终版 payload 的 ok/detail 跟着改判后的结论（run 是 push 前冻结的旧结论）。
  const recordedRun = final.status === 'failed' && run.ok ? { ...run, ok: false, detail: final.summary } : run
  // ① 驳回：群里立刻回一句，不推稿。
  if (final.status === 'refused' && run.roomId !== '' && input.postMessage !== undefined) {
    await input.postMessage({ sessionId: run.roomId, text: input.refusalText })
  }
  const afterWrite = async (): Promise<Final> => {
    if (final.status === 'failed') {
      await notifyFailedGroupOnce({
        run, final,
        ...(input.postMessage === undefined ? {} : { postMessage: input.postMessage }),
        ...(input.log === undefined ? {} : { log: input.log })
      })
    }
    return final
  }
  // ② 送达状态：有发布结局就以发布结果为准（失败/无通道不被通知投递结果覆盖）；通知结果只进日志/兜底。
  const publishOutcome = lastPostPublishOutcomeOf(run.workKey)
  const persistedPublished = persistedPostPublishedOf(run.workKey)
  const publishDelivery: DeliveryShape | undefined = publishOutcome !== undefined
    ? { state: publishOutcome.status, at: new Date(publishOutcome.at).toISOString() }
    : persistedPublished === undefined
      ? undefined
      : {
          state: persistedPublished.status,
          ...(persistedPublished.at !== undefined ? { at: new Date(persistedPublished.at).toISOString() } : {})
        }
  const recordDelivery = run.steps.length > 0 || explicitPost !== undefined || fail !== undefined
  const writeFinal = (delivery: DeliveryShape): void => {
    const detailPatch = input.postReady === true ? { detail: final.summary } : {}
    const authority = input.postReady === true ? 'ready' as const : undefined
    const readyPushPatch = input.readyPush === undefined ? {} : { readyPush: input.readyPush }
    if (input.terminal !== undefined) {
      input.append(recordedRun, input.terminal.revision, final.status, input.terminal.object, {
        ...(input.terminal.monitor === undefined ? {} : { monitor: input.terminal.monitor }),
        delivery: deliveryPayloadOf(delivery),
        ...readyPushPatch,
        ...detailPatch,
        ...failPatch,
        ...explicitPostPatch
      }, final.summary, authority)
      return
    }
    if (recordDelivery) input.append(recordedRun, input.lastRevision + 1, final.status, input.objectOf(run), { delivery: deliveryPayloadOf(delivery), ...readyPushPatch, ...detailPatch, ...failPatch, ...explicitPostPatch }, final.summary, authority)
  }
  // §9.34：成功收口默认是成稿（ready），不自动推读者通道；已发布仍是最高优先（跳过、不重复发）。
  if (final.status === 'succeeded') {
    if (wasPostPublishedOf(run.workKey) || persistedPublished !== undefined) {
      writeFinal(publishDelivery ?? { state: 'sent', reason: 'already-published', at: new Date().toISOString() })
    } else {
      writeFinal({ state: 'none', reason: 'awaiting-send' })
    }
    return final
  }
  if (input.pushState !== undefined) {
    writeFinal(publishDelivery ?? { ...input.pushState, state: typeof input.pushState.state === 'string' ? input.pushState.state : 'none' })
    return await afterWrite()
  }
  if (input.pushNotification === undefined || run.workKey === '') {
    writeFinal(publishDelivery ?? { state: 'none', reason: 'no-channel' })
    return await afterWrite()
  }
  try {
    await input.pushNotification(postGenerationNotificationOf({
      run, material: input.material, at: new Date().toISOString(), delivered: false, failureDetail: final.summary
    }))
    writeFinal(publishDelivery ?? { state: 'sent', at: new Date().toISOString() })
  } catch (error) {
    input.log?.('warn', 'post-generation-push-failed', { message: error instanceof Error ? error.message : String(error) })
    writeFinal(publishDelivery ?? { state: 'failed', reason: error instanceof Error ? error.message : String(error), at: new Date().toISOString() })
  }
  return await afterWrite()
}
