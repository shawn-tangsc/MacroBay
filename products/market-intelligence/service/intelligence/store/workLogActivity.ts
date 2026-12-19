/**
 * 殿活动条（**产品薄壳**）：实现已搬 `@platform/agent-hall/read/workLogActivity`。
 * 产品侧只补两处默认值——「疑似卡住」的阈值用运行侧同一份策略，显示名用角色表。
 *
 * 归属（P3，2026-12-20 定）：留产品装配面。判据：只补产品策略（`analysisRunStallPolicy`）
 * 与角色显示名（`agentRoleCatalog`），不写 SQL、不建表；写/建表都在平台。
 */
import {
  createWorkLogActivity as createPlatformActivity,
  registerWorkLogActivity,
  currentWorkLogActivity,
  workLogActivityActorName as actorNameOf,
  type WorkLogActivity,
  type WorkLogActivityItem,
  type WorkLogActivityOptions,
  type WorkLogActivitySnapshot,
  type WorkLogActivityStep,
  type WorkLogRunState
} from '@platform/agent-hall/read/workLogActivity'

import { agentRoleOf } from '../../../contracts/agentRoleCatalog'
import { analysisRunStallPolicy } from '../analysis/analysisRunStaleness'

export type {
  WorkLogActivity,
  WorkLogActivityItem,
  WorkLogActivityOptions,
  WorkLogActivitySnapshot,
  WorkLogActivityStep,
  WorkLogRunState
}
export { workLogActivitySteps } from '@platform/agent-hall/read/workLogActivity'
export { registerWorkLogActivity, currentWorkLogActivity }

/** 阈值只有一处（运行侧的 `analysisRunStallPolicy`），调用方给的值优先。 */
export function createWorkLogActivity(options: WorkLogActivityOptions = {}): WorkLogActivity {
  return createPlatformActivity({ stalledAfterMs: analysisRunStallPolicy.stalledAfterMs, ...options })
}

/** 活动条的一行显示名：只给角色名，不露 bot 与模型。 */
export function workLogActivityActorName(actorKey: string): string {
  return actorNameOf(actorKey, (key) => agentRoleOf(key).title)
}
