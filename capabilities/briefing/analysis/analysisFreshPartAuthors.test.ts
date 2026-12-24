import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 用户 2026-12-24 定：所有智能体任务每次开始前先开一段干净 part，没有特例；
 * 同一任务内的多问链共用这一段，任务之间不共享。
 *
 * 本线（AI 分析）的 7 个非新闻分析作者都从 `analysisRoleBindings.ts` 的
 * `registerAnalysisAuthorForRole` 一处登记，走平台分析运行通道。这里钉住：
 * 每个角色在每 run 的第一问前换一次、链内后续问题不换、下一 run 再换，
 * 且后续问题确实发到换出来的新段（不是只调用了换段却没把新段带给后续调用）。
 * 新闻分析（news-sentiment）归申猴线，已有自己的默认开用例，不在这里重复。
 */

const mocks = vi.hoisted(() => {
  const order: string[] = []
  const sessions: Array<string | undefined> = []
  const startFreshPart = vi.fn(async (input: { botId: string }) => {
    order.push(`fresh:${input.botId}`)
    return { state: 'started' as const, sessionId: `fresh-${input.botId}` }
  })
  const invoke = vi.fn(async (request: { botId: string; sessionId?: string }) => {
    order.push(`call:${request.botId}`)
    sessions.push(request.sessionId)
    return {
      outcome: { state: 'completed' as const, runId: 'run-1', text: '{}' },
      runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
    }
  })
  return { order, sessions, startFreshPart, invoke }
})

vi.mock('@platform/ai/agent/capabilities/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@platform/ai/agent/capabilities/runtime')>()
  return {
    ...actual,
    resolveAnalysisAuthorRuntime: vi.fn(async (agentId: string) => ({
      botId: `session-${agentId}`,
      port: { startFreshPart: mocks.startFreshPart, invoke: mocks.invoke } as never
    }))
  }
})

import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import {
  analysisAuthorFor,
  configureAnalysisAuthors,
  registerAnalysisAuthorForRole,
  resetAnalysisAuthors
} from '@platform/ai/analysis-run/run/authors'
import { beginAnalysisRun, endAnalysisRun, resetNewsRunContextForTest } from '@platform/ai/agent/capabilities/runtime'
import { analysisAuthorZodiacKeys, analysisRoleForTrigger, analysisRoleForZodiacKey } from './analysisRoleBindings'

const ROLES = [
  { roleKey: 'market-state', agentId: 'zodiac-rat', triggerKey: 'signal.market-state.sharp-move-btc', moduleId: 'market-state' },
  { roleKey: 'fear-greed', agentId: 'zodiac-tiger', triggerKey: 'signal.fear-greed.spike', moduleId: 'fear-greed' },
  { roleKey: 'capital', agentId: 'zodiac-goat', triggerKey: 'signal.capital.stablecoin-flow', moduleId: 'capital' },
  { roleKey: 'open-interest', agentId: 'zodiac-dog', triggerKey: 'signal.funding-rate.flip', moduleId: 'funding-rate' },
  { roleKey: 'macro-calendar', agentId: 'zodiac-dragon', triggerKey: 'signal.ust-rates.policy-path-repricing', moduleId: 'ust-rates' },
  { roleKey: 'calendarBroadcast', agentId: 'zodiac-ox', triggerKey: 'calendar.refresh', moduleId: 'macro-calendar' },
  { roleKey: 'scheduledOpen', agentId: 'zodiac-rooster', triggerKey: 'schedule.asia.open', moduleId: null }
] as const

type TextAuthor = Readonly<{
  invokeText: (request: Readonly<{ taskId: string; messages: readonly never[]; timeoutMs?: number }>) => Promise<unknown>
}>

beforeEach(() => setAnalysisDiagnosticLog(() => undefined))
afterEach(() => {
  resetNewsRunContextForTest()
  resetAnalysisDiagnosticLog()
})

describe('本线分析作者：每任务第一问前换干净 part', () => {
  it('角色表包含本线 7 个非新闻作者角色', () => {
    expect(analysisAuthorZodiacKeys).toEqual(expect.arrayContaining(ROLES.map(role => role.roleKey)))
  })

  it.each(ROLES)('$roleKey：每 run 第一问前换一次，链内多问共用，下一 run 再换', async ({ roleKey, agentId, triggerKey, moduleId }) => {
    expect(analysisRoleForTrigger(triggerKey, moduleId)).toMatchObject({ zodiacKey: roleKey, agentId })
    const author = analysisAuthorFor({ triggerKey, moduleId }) as unknown as TextAuthor
    expect(author).toBeDefined()
    expect(typeof author.invokeText).toBe('function')

    mocks.order.length = 0
    mocks.sessions.length = 0
    mocks.startFreshPart.mockClear()
    mocks.invoke.mockClear()

    const botId = `session-${agentId}`
    const runA = `run-${roleKey}-a`
    const runB = `run-${roleKey}-b`
    const ask = (taskId: string) => ({ taskId, messages: [] })

    beginAnalysisRun(runA)
    await author.invokeText(ask(runA))
    await author.invokeText(ask(runA))
    endAnalysisRun(runA)

    beginAnalysisRun(runB)
    await author.invokeText(ask(runB))
    endAnalysisRun(runB)

    expect(mocks.startFreshPart).toHaveBeenCalledTimes(2)
    expect(mocks.startFreshPart.mock.calls.every(([input]) => input.botId === botId)).toBe(true)
    expect(mocks.order).toEqual([
      `fresh:${botId}`, `call:${botId}`, `call:${botId}`,
      `fresh:${botId}`, `call:${botId}`
    ])
    // 每个 run 的第一问带上换出的新段 id；链内后续问题沿用该 bot 的当前段（同一 bot 车道内不会被别的 run 切走），
    // 所以后续调用带不带同一个 sessionId 都行，但绝不能指向别的段。
    expect(mocks.sessions[0]).toBe(`fresh-${botId}`)
    expect(mocks.sessions[2]).toBe(`fresh-${botId}`)
    expect(mocks.sessions.every(session => session === undefined || session === `fresh-${botId}`)).toBe(true)
  })

  it('整体回滚开关 MACROBAY_FRESH_PART_BEFORE_TASK=0 时本线角色不换段', async () => {
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    try {
      resetAnalysisAuthors()
      configureAnalysisAuthors({
        roleForZodiacKey: analysisRoleForZodiacKey,
        roleForTrigger: analysisRoleForTrigger,
        allowedToolsFor: () => undefined,
        buildTaskMessages: () => []
      })
      registerAnalysisAuthorForRole({
        zodiacKey: 'capital',
        timeoutMs: 1_000,
        resolveRuntime: async () => ({ botId: 'session-zodiac-goat', port: { startFreshPart: mocks.startFreshPart, invoke: mocks.invoke } as never })
      })
      mocks.order.length = 0
      mocks.sessions.length = 0
      mocks.startFreshPart.mockClear()
      mocks.invoke.mockClear()

      const author = analysisAuthorFor({ triggerKey: 'signal.capital.stablecoin-flow', moduleId: 'capital' }) as unknown as TextAuthor
      expect(author).toBeDefined()

      beginAnalysisRun('run-rollback')
      await author.invokeText({ taskId: 'run-rollback', messages: [] })
      endAnalysisRun('run-rollback')

      expect(mocks.startFreshPart).not.toHaveBeenCalled()
      expect(mocks.invoke).toHaveBeenCalledTimes(1)
      expect(mocks.sessions).toEqual([undefined])
    } finally {
      delete process.env.MACROBAY_FRESH_PART_BEFORE_TASK
      resetAnalysisAuthors()
      configureAnalysisAuthors(undefined)
    }
  })
})
