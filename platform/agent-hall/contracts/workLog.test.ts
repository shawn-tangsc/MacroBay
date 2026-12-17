/**
 * 通用层工作记录契约的判据：六类动作、统一生命周期、旧值映射、旧事件状态集合。
 *
 * 迁移口径（架构师 2026-12-17 §11.1.1）：动作与状态只有一套；旧行仍要能被解释，
 * 所以「旧闭集里每个值都在映射表里」这条是硬判据——少一个，旧行读出来就是「未知状态」。
 */
import { describe, expect, it } from 'vitest'

import {
  LEGACY_WORK_LOG_STATUS_MAP,
  WORK_LOG_ACTION_STATUS,
  workLogActions,
  workLogAiActionStatuses,
  workLogEventKinds,
  workLogLifecycleStatuses,
  workLogRuleTriggerStatuses,
  workLogStatusesOf,
  workLogWebBackfillStatuses
} from './workLog'

describe('工作记录契约', () => {
  it('六类动作，一个都不少（start/update/handoff/finish/stop/fail）', () => {
    expect([...workLogActions]).toEqual(['start', 'update', 'handoff', 'finish', 'stop', 'fail'])
  })

  it('每个动作都落到统一生命周期里的一个状态', () => {
    for (const action of workLogActions) {
      expect(workLogLifecycleStatuses).toContain(WORK_LOG_ACTION_STATUS[action])
    }
    // 交接是「链还没结束、只换了执行者」：它不能是终态。
    expect(WORK_LOG_ACTION_STATUS.handoff).toBe('running')
    expect(WORK_LOG_ACTION_STATUS.finish).toBe('succeeded')
    expect(WORK_LOG_ACTION_STATUS.stop).toBe('stopped')
    expect(WORK_LOG_ACTION_STATUS.fail).toBe('failed')
  })

  it('旧行里的每个状态值都有映射（少一个旧行就会读成「未知」）', () => {
    const legacyStatuses = new Set<string>([
      ...workLogRuleTriggerStatuses,
      ...workLogAiActionStatuses,
      ...workLogWebBackfillStatuses
    ])
    for (const status of legacyStatuses) {
      expect(LEGACY_WORK_LOG_STATUS_MAP[status], status).toBeDefined()
      expect(workLogLifecycleStatuses).toContain(LEGACY_WORK_LOG_STATUS_MAP[status])
    }
    // 两条最容易读错的：只记事件 = 办成了；开始过没产出 = 停了（不是失败）。
    expect(LEGACY_WORK_LOG_STATUS_MAP.recorded).toBe('succeeded')
    expect(LEGACY_WORK_LOG_STATUS_MAP.abandoned).toBe('stopped')
  })

  it('旧事件类型仍能查出自己的状态集合（历史行读侧要用）', () => {
    for (const kind of workLogEventKinds) {
      expect(workLogStatusesOf(kind).length).toBeGreaterThan(0)
    }
  })
})
