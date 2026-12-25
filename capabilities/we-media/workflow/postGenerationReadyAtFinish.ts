/**
 * §9.34 收口落成稿：终审过、有效成品且尚未发布 → 写成稿（ready）并同一步标候选 used。
 * 这里不调用任何发布口；成稿要等用户点「发送」才变成已发（发布入口在 postSendService）。
 */
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { postTitleOf } from '../contracts/postGenerationPost'
import { finalNotReadyFailureOf } from './postGenerationFailure'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import { publishedOutcomeOf } from './postGenerationPublished'
import { writePostReadyOf } from './postGenerationReadyPort'
import { finalReadyOf } from './postGenerationReview'

type FinalConclusion = Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>
type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export function readyAtFinishOf(input: Readonly<{
  run: GroupTaskRun
  final: FinalConclusion
  snake: string
  log?: LogFn
}>): Readonly<{ readyNow: boolean; final: FinalConclusion }> {
  const { run, final } = input
  const readyNow = final.status === 'succeeded' && finalReadyOf(run) && !publishedOutcomeOf(run)
  if (!readyNow) return { readyNow: false, final }
  const snapshot = postSnapshotOfRunStepsOf(run.steps)
  const readyTitle = postTitleOf(snapshot.title)
  const readyBody = snapshot.body.trim()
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
  return { readyNow: true, final: { ...final, summary: '已完成 · 成稿（待发送）' } }
}
