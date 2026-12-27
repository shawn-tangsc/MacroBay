/**
 * §9.34 收口落成稿：终审过、有效成品且尚未发布 → 写成稿（ready）并同一步标候选 used。
 * 这里不调用任何发布口；成稿要等用户点「发送」才变成已发（发布入口在 postSendService）。
 */
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { postTitleOf } from '../contracts/postGenerationPost'
import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { finalNotReadyFailureOf } from './postGenerationFailure'
import type { PostGenerationMaterial } from './postGenerationMaterial'
import type { PostNotificationDraft } from './postGenerationNotifier'
import { postSnapshotOfRunStepsOf, reportedFinishPostOf } from './postGenerationPostOf'
import { publishedOutcomeOf } from './postGenerationPublished'
import { latestPostPayloadOf, pushReadyPhoneOf, type ReadyPush } from './postGenerationReadyPush'
import { writePostReadyOf } from './postGenerationReadyPort'
import { finalReadyOf } from './postGenerationReview'

type FinalConclusion = Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>
type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export async function readyAtFinishOf(input: Readonly<{
  run: GroupTaskRun
  final: FinalConclusion
  snake: string
  material: PostGenerationMaterial
  push?: (draft: PostNotificationDraft) => Promise<unknown> | unknown
  workLog?: Partial<Pick<PostWorkLogStorePort, 'detail'>>
  log?: LogFn
  /** §9.60.4 A/B 试跑：不写发帖库 ready、不推成稿手机、不标候选 used；结论照常 succeeded。 */
  trial?: boolean
}>): Promise<Readonly<{ readyNow: boolean; final: FinalConclusion; readyPush?: ReadyPush }>> {
  const { run, final } = input
  if (input.trial === true) {
    input.log?.('info', 'post-generation-trial-skip-ready', { order: run.workKey })
    return { readyNow: false, final }
  }
  const explicit = reportedFinishPostOf(run, final)
  const readyNow = final.status === 'succeeded' && (explicit !== undefined || finalReadyOf(run)) && !publishedOutcomeOf(run)
  if (!readyNow) return { readyNow: false, final }
  const snapshot = explicit === undefined ? postSnapshotOfRunStepsOf(run.steps) : undefined
  const readyTitle = explicit?.title ?? postTitleOf(snapshot!.title)
  const readyBody = explicit?.body ?? snapshot!.body.trim()
  const written = readyTitle === undefined || readyBody === ''
    ? 'invalid' as const
    : writePostReadyOf({ workKey: run.workKey, title: readyTitle, body: readyBody, at: Date.now() })
  if (written === 'invalid') {
    input.log?.('warn', 'post-generation-ready-invalid', { order: run.workKey })
    return { readyNow: false, final: { status: 'failed', summary: finalNotReadyFailureOf(input.snake) } }
  }
  if (written === 'not-wired' || written === 'unavailable') {
    input.log?.('warn', 'post-generation-ready-unwritten', { order: run.workKey, result: written })
  } else {
    input.log?.('info', 'post-generation-ready', { order: run.workKey, result: written })
  }
  let readyPush: ReadyPush | undefined
  if (written === 'ready') {
    readyPush = await pushReadyPhoneOf({
      workKey: run.workKey,
      notification: explicit === undefined
        ? { kind: 'run', run, material: input.material }
        : { kind: 'post', title: readyTitle!, body: readyBody },
      ...(input.push === undefined ? {} : { push: input.push }),
      latestPayload: latestPostPayloadOf(input.workLog, run.workKey),
      ...(input.log === undefined ? {} : { log: input.log })
    })
  }
  return {
    readyNow: true,
    final: { ...final, summary: '已完成 · 成稿（待发送）' },
    ...(readyPush === undefined ? {} : { readyPush })
  }
}
