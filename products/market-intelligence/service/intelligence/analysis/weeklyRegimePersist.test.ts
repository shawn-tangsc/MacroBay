import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun } from '@capabilities/briefing/browser'
import { marketRuntimeLine } from '../analysis-runtime/marketRuntimeLine'

/**
 * 周档写预测台账那一跳（技术方案 186 §1，2026-12-13 接线）。
 *
 * 判的是三件事，都在这条线上：
 * 1. **周档才写**：别的运行一行不多；
 * 2. **到期时刻按读者时区**：上海与纽约各拿到自己的「下周一 08:00」，不是写死的 08:00Z；
 * 3. **档位来自判读状态机**：读不到就不写，并且留一行具名痕迹（不许静默、不许拿占位档顶上）。
 */
const now = '2026-12-15T00:00:00.000Z'

const run = (triggerKey = 'market-state.weekly.2026-W51'): AnalysisRun => ({
  id: 'mi-ar-weekly-1', schemaVersion: 1, analysisKind: 'market', moduleId: 'market-state',
  eventGroupId: 'mi-eg-weekly-1', snapshotId: 'mi-es-1', snapshotHash: 'hash-1',
  analysisPhase: 'initial', triggerKey, status: 'running', attempt: 1,
  policyVersion: 'p', promptVersion: 'market-analysis-v3', skillVersion: 'market-analysis-s-v1',
  outputSchemaVersion: 3, queuedAt: now
} as never)

const snapshot = { id: 'mi-es-1', eventGroupId: 'mi-eg-weekly-1', asOf: now } as never
const output = { scenarios: [], conclusion: { direction: 'range', summary: '这一周判不出方向。' } } as never

function deps(overrides: Record<string, unknown> = {}) {
  const commitSuccessfulAnalysis = vi.fn()
  const logPushDiagnostic = vi.fn()
  const base = {
    repository: {
      getEventGroup: () => ({ currentSummaryId: null }),
      latestSummaryVersion: () => 0,
      commitSuccessfulAnalysis,
      triggerReasonOf: () => 'market-state-weekly',
      recordPushOutcome: vi.fn()
    },
    snapshot,
    now,
    idFactory: () => 'x1',
    timeZone: 'Asia/Shanghai',
    logPushDiagnostic,
    ...overrides
  }
  return { deps: base as never, commitSuccessfulAnalysis, logPushDiagnostic }
}

const predictionsOf = (commit: ReturnType<typeof vi.fn>) =>
  (commit.mock.calls[0]![0] as { predictions: readonly { conditions: readonly string[]; verificationDueAt: string }[] }).predictions

describe('周档写一行预测', () => {
  it('writes it with the reader\'s next Monday 08:00 and the regime from the state machine', async () => {
    const { deps: value, commitSuccessfulAnalysis } = deps({ readRegime: () => 'risk-off' })
    await marketRuntimeLine.persist(run(), output, value)
    const predictions = predictionsOf(commitSuccessfulAnalysis)
    expect(predictions).toHaveLength(1)
    expect(predictions[0]).toMatchObject({ conditions: ['regime_persisted(risk-off)'] })
    // 上海读者的下周一 08:00 ＝ 00:00Z（写死 08:00Z 的实现会在这里红）。
    expect(predictions[0]!.verificationDueAt).toBe('2026-12-21T00:00:00.000Z')
  })

  it('gives a New York reader their own instant, not Shanghai\'s', async () => {
    const { deps: value, commitSuccessfulAnalysis } = deps({ readRegime: () => 'risk-on', timeZone: 'America/New_York' })
    await marketRuntimeLine.persist(run(), output, value)
    expect(predictionsOf(commitSuccessfulAnalysis)[0]!.verificationDueAt).toBe('2026-12-21T13:00:00.000Z')
  })

  it('leaves every other run alone', async () => {
    const { deps: value, commitSuccessfulAnalysis, logPushDiagnostic } = deps({ readRegime: () => 'risk-off' })
    await marketRuntimeLine.persist(run('signal.market-state.range-break'), output, value)
    expect(predictionsOf(commitSuccessfulAnalysis)).toHaveLength(0)
    // 推送路径自己也会写诊断行；这里只问「周档那条跳过」有没有发生。
    expect(logPushDiagnostic.mock.calls.some(([entry]) => (entry as { marker?: string }).marker === 'MI_WEEKLY_REGIME_PREDICTION_SKIPPED')).toBe(false)
  })

  it('writes nothing and leaves a named trace when the regime cannot be read', async () => {
    const { deps: value, commitSuccessfulAnalysis, logPushDiagnostic } = deps()
    await marketRuntimeLine.persist(run(), output, value)
    expect(predictionsOf(commitSuccessfulAnalysis)).toHaveLength(0)
    expect(logPushDiagnostic).toHaveBeenCalledWith(expect.objectContaining({
      marker: 'MI_WEEKLY_REGIME_PREDICTION_SKIPPED',
      stage: 'ledger',
      reason: 'no-regime'
    }))
  })
})
