import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { lastPostPublishOutcomeOf, persistedPostPublishedOf, wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'

import { draftReadyOf, publishedReceiptOf } from './postGenerationReview'
import { textAtOf } from './postGenerationNaming'

/** §9.23 已发布判据：回执，或内存发布结局 sent/unconfirmed，或持久已发布（发帖库/工作记录）。 */
export function publishedOutcomeOf(run: GroupTaskRun): boolean {
  if (publishedReceiptOf(run.steps) !== undefined) return true
  if (run.workKey === '') return false
  if (wasPostPublishedOf(run.workKey)) return true
  const outcome = lastPostPublishOutcomeOf(run.workKey)?.status
  if (outcome === 'sent' || outcome === 'unconfirmed') return true
  return persistedPostPublishedOf(run.workKey) !== undefined
}

export function publishedConfirmedOf(run: GroupTaskRun): boolean {
  return publishedReceiptOf(run.steps) !== undefined || publishedOutcomeOf(run)
}

/** 缺项/审卡 redo 边界：进入写作阶段（正文/审正文/标题/审标题已交或成稿已齐）后不得退回开工卡清空步骤。 */
export function writingStartedOf(run: GroupTaskRun): boolean {
  return textAtOf(run, 7).length > 0 || textAtOf(run, 8).length > 0 || textAtOf(run, 9).length > 0 || textAtOf(run, 10).length > 0
    || draftReadyOf({ draft: textAtOf(run, 7), draftReview: textAtOf(run, 8), title: textAtOf(run, 9) })
}
