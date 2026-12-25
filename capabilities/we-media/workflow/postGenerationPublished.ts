import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { lastPostPublishOutcomeOf, persistedPostPublishedOf, wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'

import { finalReadyOf, publishedReceiptOf } from './postGenerationReview'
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

/** 写作阶段边界（9 棒）：正文/标题/终审已交或成稿已齐后不得退回开工卡清空步骤。 */
export function writingStartedOf(run: GroupTaskRun): boolean {
  return textAtOf(run, 6).length > 0 || textAtOf(run, 7).length > 0 || textAtOf(run, 8).length > 0
    || finalReadyOf(run)
}
