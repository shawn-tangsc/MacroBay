import { describe, expect, it, vi } from 'vitest'

import { createRunTermination } from '../analysis-runtime/analysisRuntimeDeps'

/**
 * 2026-12-20 状态语义（架构师裁定）：
 * - `analysis-event-stale` → 终态 `stale`（不记 failed、不发失败通知）；
 * - `analysis-news-score-below-threshold` 且分数有效（`score=<n>`）→ 终态 `skipped`（正常跳过）；
 * - 真失败（再问仍缺的 `score-missing`、provider 错误等）照旧 `failed`。
 */
const T = '2026-12-20T02:00:00.000Z'
function harness(triggerKey = 'signal.news-sentiment.strong-story') {
  const updates: Array<Record<string, unknown>> = []
  const notifyManualFailure = vi.fn(async () => undefined)
  const termination = createRunTermination({
    repository: {
      updateRunStatus: (value: Record<string, unknown>) => { updates.push(value); return true },
      getRun: (id: string) => ({ id, triggerKey, analysisKind: 'news', queuedAt: T }),
      listRuns: () => []
    } as never,
    now: () => T,
    notifyManualFailure
  })
  return { updates, notifyManualFailure, termination }
}

describe('分析运行终态：正常跳过与过期不是失败', () => {
  it('event-stale 写 stale，不发失败通知', async () => {
    const h = harness()
    const result = await h.termination.fail('run-1', 'failed', 'analysis-event-stale', '不能：事件已过时效（2026-12-15 距今 4 天）')
    expect(result).toMatchObject({ status: 'stale', errorCode: 'analysis-event-stale' })
    expect(h.updates).toEqual([{
      id: 'run-1', status: 'stale', completedAt: T,
      failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
    }])
    expect(h.notifyManualFailure).not.toHaveBeenCalled()
  })

  it('合法分数低于门槛写 skipped，不发失败通知', async () => {
    const h = harness()
    const result = await h.termination.fail('run-2', 'failed', 'analysis-news-score-below-threshold', 'score=5')
    expect(result).toMatchObject({ status: 'skipped', errorCode: 'analysis-news-score-below-threshold' })
    expect(h.updates[0]).toMatchObject({ id: 'run-2', status: 'skipped', failureDetailCode: 'score=5' })
    expect(h.notifyManualFailure).not.toHaveBeenCalled()
  })

  it('再问仍缺的 score-missing 是真失败（写 failed）', async () => {
    const h = harness('news.manual')
    const result = await h.termination.fail('run-3', 'failed', 'analysis-news-score-below-threshold', 'score-missing:s1')
    expect(result).toMatchObject({ status: 'failed', errorCode: 'analysis-news-score-below-threshold' })
    expect(h.updates[0]).toMatchObject({ id: 'run-3', status: 'failed', failureDetailCode: 'score-missing:s1' })
    expect(h.notifyManualFailure).toHaveBeenCalledTimes(1)
  })

  it('旧的纯 score-missing（无缺项列表）仍按真失败', async () => {
    const h = harness()
    const result = await h.termination.fail('run-4', 'failed', 'analysis-news-score-below-threshold', 'score-missing')
    expect(result.status).toBe('failed')
    expect(h.updates[0]).toMatchObject({ status: 'failed' })
  })

  it('provider 错误照旧 failed', async () => {
    const h = harness()
    const result = await h.termination.fail('run-5', 'failed', 'analysis-provider-error', 'dsh-run-timeout')
    expect(result).toMatchObject({ status: 'failed', errorCode: 'analysis-provider-error' })
  })
})
