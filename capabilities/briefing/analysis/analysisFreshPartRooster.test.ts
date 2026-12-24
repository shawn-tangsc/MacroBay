import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  beginAnalysisRun,
  endAnalysisRun,
  resetNewsRunContextForTest
} from '@platform/ai/agent/capabilities/runtime'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import {
  analysisAuthorFor,
  configureAnalysisAuthors,
  registerAnalysisAuthorForRole,
  resetAnalysisAuthors
} from '@platform/ai/analysis-run/run/authors'

/**
 * 酉鸡（scheduledOpen）也受用户 2026-12-24 的换段口径约束：
 * 每个任务（一次分析运行）开始前先开一段干净 part，多问链内共用这一段，任务之间不共享。
 * 平台通用机制（作者默认开 + run 边界 begin/end）覆盖它；这里钉住酉鸡角色确实走通，
 * 防止以后只对某一条线开、或回滚开关误伤。
 */

function harness() {
  const order: string[] = []
  const startFreshPart = vi.fn(async () => {
    order.push('fresh')
    return { state: 'started' as const, sessionId: 'session-fresh' }
  })
  const invoke = vi.fn(async (request: { idempotencyKey: string }) => {
    order.push(`call:${request.idempotencyKey}`)
    return {
      outcome: { state: 'completed' as const, runId: 'run-1', text: '{}' },
      runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
    }
  })
  configureAnalysisAuthors({
    roleForZodiacKey: (zodiacKey) => zodiacKey === 'scheduledOpen'
      ? { zodiacKey: 'scheduledOpen', agentId: 'zodiac-rooster' }
      : undefined,
    roleForTrigger: (triggerKey) => triggerKey === 'schedule.asia.open'
      ? { zodiacKey: 'scheduledOpen', agentId: 'zodiac-rooster' }
      : undefined,
    allowedToolsFor: () => undefined,
    buildTaskMessages: () => []
  })
  registerAnalysisAuthorForRole({
    zodiacKey: 'scheduledOpen',
    timeoutMs: 1_000,
    resolveRuntime: async () => ({ botId: 'session-rooster', port: { startFreshPart, invoke } as never })
  })
  const author = analysisAuthorFor({ triggerKey: 'schedule.asia.open' })!
  return { order, startFreshPart, invoke, author }
}

const ask = (taskId: string) => ({ taskId, messages: [], parse: (value: unknown) => value })

beforeEach(() => setAnalysisDiagnosticLog(() => undefined))
afterEach(() => {
  resetAnalysisAuthors()
  configureAnalysisAuthors(undefined)
  resetNewsRunContextForTest()
  resetAnalysisDiagnosticLog()
  delete process.env.MACROBAY_FRESH_PART_BEFORE_TASK
  delete process.env.MACROBAY_FRESH_PART_AFTER_NEWS
})

describe('酉鸡分析任务：每任务前换干净 part', () => {
  it('一次运行（多问链）只在第一问前换一次，链内后续问题不换', async () => {
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1') as never)
    await h.author.invoke(ask('run-1') as never)
    endAnalysisRun('run-1')

    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.order[0]).toBe('fresh')
    expect(h.order.slice(1).every((step) => step.startsWith('call:'))).toBe(true)
  })

  it('任务之间不共享：上一任务结束、下一任务开始前再换一次', async () => {
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1') as never)
    endAnalysisRun('run-1')
    beginAnalysisRun('run-2')
    await h.author.invoke(ask('run-2') as never)
    endAnalysisRun('run-2')

    expect(h.startFreshPart).toHaveBeenCalledTimes(2)
    expect(h.order).toEqual([
      'fresh', 'call:analysis:run-1:1',
      'fresh', 'call:analysis:run-2:1'
    ])
  })

  it('默认开（不设任何开关也换）', async () => {
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1') as never)
    endAnalysisRun('run-1')
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
  })

  it('整体回滚开关显式关闭时不换', async () => {
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1') as never)
    endAnalysisRun('run-1')
    expect(h.startFreshPart).not.toHaveBeenCalled()
  })
})
