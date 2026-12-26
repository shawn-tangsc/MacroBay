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

import { derivativesAnalysisHookContributions } from './hooks'

/**
 * 戌狗（永续持仓/资金费率）智能体任务入口回归（用户 2026-12-24 定：所有智能体任务每次开始前先开
 * 一段干净 part，没有特例；同一任务内多问链共用这一段，任务之间不共享）。平台 f48a3844b 落地后
 * 本线无需改实现；这里钉住本线的两个信号触发键（signal.open-interest.* / signal.funding-rate.*）
 * 与手动「重新生成」（manual.refresh + moduleId）都经平台作者登记通道，每单第一问前换一次、
 * 下一单再换、整体回滚开关可用。
 */
const DOG_ROLE = Object.freeze({ zodiacKey: 'open-interest', agentId: 'zodiac-dog' })
const DOG_BOT_ID = 'session-zodiac-dog'

const HOOK_TRIGGERS = derivativesAnalysisHookContributions.flatMap((contribution) =>
  (contribution.slots.triggerKeys ?? []).flatMap((triggerKey) =>
    typeof triggerKey.moduleId === 'string'
      ? [{ prefix: triggerKey.prefix, moduleId: triggerKey.moduleId }]
      : []
  )
)
const HOOK_MODULES = new Set<string>(HOOK_TRIGGERS.map((trigger) => trigger.moduleId))

function roleForTrigger(triggerKey: string | undefined, moduleId?: string | null) {
  if (triggerKey === undefined) return undefined
  if (HOOK_TRIGGERS.some((trigger) =>
    triggerKey.startsWith(trigger.prefix) && (moduleId === undefined || trigger.moduleId === moduleId))) {
    return DOG_ROLE
  }
  // 手动「重新生成」：manual.refresh / manual.initial 带 moduleId 时归该模块的生肖（与平台 resolver 同口径）。
  if ((triggerKey === 'manual.refresh' || triggerKey === 'manual.initial')
    && typeof moduleId === 'string' && HOOK_MODULES.has(moduleId)) {
    return DOG_ROLE
  }
  return undefined
}

let freshCounter = 0
const order: string[] = []
const calls: Array<{ idempotencyKey: string; sessionId?: string }> = []
const startFreshPart = vi.fn(async (input: { botId: string }) => {
  order.push(`fresh:${input.botId}`)
  freshCounter += 1
  return { state: 'started' as const, sessionId: `fresh-${input.botId}-${freshCounter}` }
})
const invoke = vi.fn(async (request: { botId: string; sessionId?: string; idempotencyKey: string }) => {
  // 纯文本调用的幂等键末尾是 startedAt；断言只钉任务链前缀，不钉时间戳。
  const label = request.idempotencyKey.startsWith('text:')
    ? request.idempotencyKey.slice(0, request.idempotencyKey.lastIndexOf(':'))
    : request.idempotencyKey
  order.push(`call:${label}`)
  calls.push({ idempotencyKey: label, ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }) })
  return {
    outcome: { state: 'completed' as const, runId: 'run-1', text: '{}' },
    runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
  }
})
const logs: Array<{ event: string; level: string; fields?: Record<string, unknown> }> = []

function registerDogAuthor(): void {
  configureAnalysisAuthors({
    roleForZodiacKey: (key) => key === DOG_ROLE.zodiacKey ? DOG_ROLE : undefined,
    roleForTrigger,
    allowedToolsFor: () => undefined,
    buildTaskMessages: () => []
  })
  registerAnalysisAuthorForRole({
    zodiacKey: DOG_ROLE.zodiacKey,
    timeoutMs: 1_000,
    resolveRuntime: async () => ({
      botId: DOG_BOT_ID,
      port: { startFreshPart, invoke } as never
    })
  })
}

beforeEach(() => {
  order.length = 0
  calls.length = 0
  logs.length = 0
  freshCounter = 0
  startFreshPart.mockClear()
  invoke.mockClear()
  setAnalysisDiagnosticLog((level, event, fields) => { logs.push({ event, level, ...(fields === undefined ? {} : { fields }) }) })
  registerDogAuthor()
})

afterEach(() => {
  resetAnalysisAuthors()
  configureAnalysisAuthors(undefined)
  resetNewsRunContextForTest()
  resetAnalysisDiagnosticLog()
  delete process.env.MACROBAY_FRESH_PART_BEFORE_TASK
  delete process.env.MACROBAY_FRESH_PART_AFTER_NEWS
})

const signalAndManualEntries = [
  { name: '永续持仓信号', triggerKey: 'signal.open-interest.crowd-buildup', moduleId: 'open-interest' },
  { name: '资金费率信号', triggerKey: 'signal.funding-rate.sign-flip', moduleId: 'funding-rate' },
  { name: '手动重新生成', triggerKey: 'manual.refresh', moduleId: 'funding-rate' }
] as const

describe('戌狗线智能体任务入口：平台通用换段机制回归', () => {
  it('本线 hook 声明两个信号前缀，且信号与手动入口都路由到 zodiac-dog/open-interest', () => {
    const signalPrefixes = [...new Set(HOOK_TRIGGERS.map((trigger) => trigger.prefix)
      .filter((prefix) => prefix.startsWith('signal.')))].sort()
    expect(signalPrefixes).toEqual([
      'signal.funding-rate.',
      'signal.open-interest.'
    ])
    // 资金费率结算点快速点评：两个身份各声明一次，按 moduleId 路由。
    expect(new Set(HOOK_TRIGGERS
      .filter((trigger) => trigger.prefix === 'schedule.positioning.settlement')
      .map((trigger) => trigger.moduleId))).toEqual(new Set(['open-interest', 'funding-rate']))
    for (const entry of signalAndManualEntries) {
      expect(analysisAuthorFor({ triggerKey: entry.triggerKey, moduleId: entry.moduleId })).toBeDefined()
    }
  })

  it.each(signalAndManualEntries)('$name：每单第一问前换一次，下一单再换', async ({ triggerKey, moduleId }) => {
    const author = analysisAuthorFor({ triggerKey, moduleId })!
    const ask = (taskId: string) => ({ taskId, messages: [], parse: (value: unknown) => value })

    beginAnalysisRun('run-first')
    await author.invoke(ask('run-first') as never)
    endAnalysisRun('run-first')
    beginAnalysisRun('run-second')
    await author.invoke(ask('run-second') as never)
    endAnalysisRun('run-second')

    expect(startFreshPart).toHaveBeenCalledTimes(2)
    expect(startFreshPart.mock.calls.every(([input]) => input.botId === DOG_BOT_ID)).toBe(true)
    expect(order).toEqual([
      `fresh:${DOG_BOT_ID}`, 'call:analysis:run-first:1',
      `fresh:${DOG_BOT_ID}`, 'call:analysis:run-second:1'
    ])
    // 每单第一问都明确发到这次换出来的新段，不是靠服务端猜当前 part。
    expect(calls[0]?.sessionId).toBe(`fresh-${DOG_BOT_ID}-1`)
    expect(calls[1]?.sessionId).toBe(`fresh-${DOG_BOT_ID}-2`)
    expect(logs.filter((entry) => entry.event === 'MI_DSH_FRESH_PART' && entry.fields?.state === 'started')).toHaveLength(2)
  })

  it('多问链（q1…qN）只在第一问前换一次，链内不换、各问都用同一新段；下一条链再换', async () => {
    const author = analysisAuthorFor({ triggerKey: 'signal.open-interest.crowd-buildup', moduleId: 'open-interest' }) as unknown as {
      invokeText: (request: { taskId: string; messages: readonly never[] }) => Promise<unknown>
    }
    const ask = (taskId: string) => ({ taskId, messages: [] })

    beginAnalysisRun('run-chain-a')
    await author.invokeText(ask('run-chain-a:q1'))
    await author.invokeText(ask('run-chain-a:q2'))
    await author.invokeText(ask('run-chain-a:q3'))
    endAnalysisRun('run-chain-a')

    beginAnalysisRun('run-chain-b')
    await author.invokeText(ask('run-chain-b:q1'))
    endAnalysisRun('run-chain-b')

    expect(startFreshPart).toHaveBeenCalledTimes(2)
    expect(order).toEqual([
      `fresh:${DOG_BOT_ID}`, 'call:text:run-chain-a:q1:0', 'call:text:run-chain-a:q2:0', 'call:text:run-chain-a:q3:0',
      `fresh:${DOG_BOT_ID}`, 'call:text:run-chain-b:q1:0'
    ])
    // 链内 q2/q3 与 q1 共用同一个新段；下一条链换新段。
    expect(calls.slice(0, 3).map((call) => call.sessionId)).toEqual([
      `fresh-${DOG_BOT_ID}-1`, `fresh-${DOG_BOT_ID}-1`, `fresh-${DOG_BOT_ID}-1`
    ])
    expect(calls[3]?.sessionId).toBe(`fresh-${DOG_BOT_ID}-2`)
  })

  it.each(['MACROBAY_FRESH_PART_BEFORE_TASK', 'MACROBAY_FRESH_PART_AFTER_NEWS'])(
    '整体回滚开关 %s=0 时不换段、照常跑这一单',
    async (envKey) => {
      process.env[envKey] = '0'
      resetAnalysisAuthors()
      registerDogAuthor()
      const author = analysisAuthorFor({ triggerKey: 'signal.funding-rate.sign-flip', moduleId: 'funding-rate' })!
      const ask = (taskId: string) => ({ taskId, messages: [], parse: (value: unknown) => value })

      beginAnalysisRun('run-rollback')
      await author.invoke(ask('run-rollback') as never)
      endAnalysisRun('run-rollback')

      expect(startFreshPart).not.toHaveBeenCalled()
      expect(invoke).toHaveBeenCalledTimes(1)
      expect(calls).toEqual([{ idempotencyKey: 'analysis:run-rollback:1' }])
    }
  )
})
