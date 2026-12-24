import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  createAnalysisRunEngine,
  type AnalysisRunDriver,
  type AnalysisRunEnginePorts
} from './engine'
import type { AnalysisRun } from '../contracts/analysisRun'
import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'

const run = (id: string): AnalysisRun => ({
  id,
  schemaVersion: 1,
  analysisKind: 'market',
  eventGroupId: 'group-1',
  snapshotId: 'snapshot-1',
  snapshotHash: 'hash-1',
  analysisPhase: 'initial',
  triggerKey: 'manual.refresh',
  idempotencyKey: `key-${id}`,
  status: 'queued',
  attempt: 1,
  retryOfRunId: null,
  modelProviderId: null,
  modelId: null,
  policyVersion: 'v1',
  promptVersion: 'v1',
  skillVersion: 'v1',
  outputSchemaVersion: 3,
  jobRunId: null,
  traceId: null,
  failureCode: null,
  failureDetailCode: null,
  validationMode: null,
  queuedAt: '2026-12-22T00:00:00.000Z',
  startedAt: null,
  completedAt: null
})

type Validation = Readonly<{ ok: boolean; errorCode?: string; rule?: string; detail?: string }>

function driverOf(overrides: Partial<AnalysisRunDriver<null, null, Validation>> = {}): AnalysisRunDriver<null, null, Validation> {
  return {
    resolveModelGate: vi.fn(async () => ({ state: 'proceed' as const, model: null })),
    freezeEvidence: vi.fn(async () => ({ state: 'ready' as const, frozen: null })),
    prepareContext: vi.fn(async () => ({ state: 'ok' as const, context: null })),
    buildMessages: vi.fn(async () => []),
    validateOutput: vi.fn(({ raw }) => ({ ok: raw.length >= 0 })),
    isRepairable: () => false,
    isContentRule: () => false,
    repairMessages: () => [],
    finalizeValidation: vi.fn(async ({ validated }) => ({ state: 'ok' as const, validated })),
    persist: vi.fn(async () => undefined),
    ...overrides
  }
}

function portsOf(input: Readonly<{
  record: AnalysisRun
  authorFor?: AnalysisRunEnginePorts['authorFor']
  directInvoke?: unknown
}>): {
  ports: AnalysisRunEnginePorts
  updateRunStatus: ReturnType<typeof vi.fn>
  notifyManualFailure: ReturnType<typeof vi.fn>
  activityEnd: ReturnType<typeof vi.fn>
} {
  const updateRunStatus = vi.fn(() => true)
  const notifyManualFailure = vi.fn(async () => undefined)
  const activityEnd = vi.fn()
  const ports = {
    repository: {
      getRun: (id: string) => id === input.record.id ? input.record : undefined,
      claimRun: () => true,
      updateRunStatus
    },
    ...(input.authorFor === undefined ? {} : { authorFor: input.authorFor }),
    now: () => '2026-12-22T00:00:00.000Z',
    timeZone: () => 'UTC',
    activity: { begin: vi.fn(), beat: vi.fn(), end: activityEnd },
    termination: {
      isGateExempt: () => true,
      runLineOf: () => 'event' as const,
      decideNotice: () => ({ kind: 'none' as const }),
      notifyManualFailure,
      cancelledCode: 'analysis-cancelled'
    },
    markers: {
      ruleNotApplicable: 'MI_ANALYSIS_RULE_NOT_APPLICABLE',
      storageFailed: 'MI_ANALYSIS_STORAGE_FAILED'
    },
    // 旧实现的直连回退读 `ports.invoke`；即使类型上已删掉这个端口，也把它挂上来钓回退。
    ...(input.directInvoke === undefined ? {} : { invoke: input.directInvoke })
  } as unknown as AnalysisRunEnginePorts
  return { ports, updateRunStatus, notifyManualFailure, activityEnd }
}

describe('analysis engine author registration gate', () => {
  it('fails with analysis-author-not-registered before any model call when no author is registered', async () => {
    const record = run('run-no-author')
    const directInvoke = vi.fn(async () => {
      throw new Error('direct invoke fallback must not be called')
    })
    const driver = driverOf()
    const { ports, updateRunStatus, notifyManualFailure, activityEnd } = portsOf({
      record,
      authorFor: () => undefined,
      directInvoke
    })
    const engine = createAnalysisRunEngine(ports, driver)

    const result = await engine.run({ analysisRunId: record.id })

    expect(result).toEqual({ status: 'failed', errorCode: ANALYSIS_ERROR_CODES.authorNotRegistered })
    expect(updateRunStatus).toHaveBeenCalledWith(expect.objectContaining({
      id: record.id,
      status: 'failed',
      failureCode: 'analysis-author-not-registered',
      failureDetailCode: 'author-not-registered'
    }))
    expect(notifyManualFailure).toHaveBeenCalledWith(expect.objectContaining({
      failureCode: 'analysis-author-not-registered',
      failureDetailCode: 'author-not-registered'
    }))
    expect(activityEnd).toHaveBeenCalledWith(record.id)
    // 失败发生在发起模型调用之前：不解析模型、不冻结上下文、不拼消息、不碰直连供应商。
    expect(directInvoke).not.toHaveBeenCalled()
    expect(driver.resolveModelGate).not.toHaveBeenCalled()
    expect(driver.freezeEvidence).not.toHaveBeenCalled()
    expect(driver.prepareContext).not.toHaveBeenCalled()
    expect(driver.buildMessages).not.toHaveBeenCalled()
  })

  it('uses the registered author invocation instead of the direct model port', async () => {
    const record = run('run-with-author')
    const directInvoke = vi.fn(async () => {
      throw new Error('direct invoke fallback must not be called')
    })
    const authorInvoke = vi.fn(async () => ({
      ok: true as const,
      output: { conclusion: { summary: 'ok' } },
      providerId: 'dsh',
      modelId: 'zodiac-rat',
      trace: { taskId: record.id, providerId: 'dsh', modelId: 'zodiac-rat', durationMs: 1 }
    }))
    const driver = driverOf()
    const { ports, updateRunStatus } = portsOf({
      record,
      authorFor: () => ({ invoke: authorInvoke as never }),
      directInvoke
    })
    const engine = createAnalysisRunEngine(ports, driver)

    const result = await engine.run({ analysisRunId: record.id })

    expect(result).toEqual({ status: 'succeeded' })
    expect(authorInvoke).toHaveBeenCalledTimes(1)
    expect(directInvoke).not.toHaveBeenCalled()
    expect(driver.resolveModelGate).not.toHaveBeenCalled()
    expect(updateRunStatus).not.toHaveBeenCalled()
  })

  it('does not keep the direct-invoke fallback in the engine source', () => {
    const source = readFileSync(join(__dirname, 'engine.ts'), 'utf8')
    expect(source).not.toContain('ports.invoke')
    expect(source).not.toContain('authorInvocation ??')
    expect(source).not.toMatch(/authorInvocation\s*===\s*undefined\s*\?\s*await\s+driver\.resolveModelGate/u)
  })

  it('records the fresh-part sessionId on the run author and the io call', async () => {
    const record = run('run-with-session')
    const authorInvoke = vi.fn(async () => ({
      ok: true as const,
      output: { conclusion: { summary: 'ok' } },
      providerId: 'dsh',
      modelId: 'zodiac-rat',
      trace: {
        taskId: record.id, providerId: 'dsh', modelId: 'zodiac-rat',
        sessionId: 'session-fresh', durationMs: 1
      }
    }))
    const driver = driverOf()
    const { ports } = portsOf({
      record,
      authorFor: () => ({ invoke: authorInvoke as never })
    })
    const recordRunAuthor = vi.fn()
    const complete = vi.fn()
    const mutable = ports as unknown as {
      recordRunAuthor: typeof recordRunAuthor
      io: {
        begin: () => { id: string }
        complete: typeof complete
        completeTransportError: () => void
      }
    }
    mutable.recordRunAuthor = recordRunAuthor
    mutable.io = {
      begin: () => ({ id: 'io-1' }),
      complete,
      completeTransportError: vi.fn()
    }
    const engine = createAnalysisRunEngine(ports, driver)

    const result = await engine.run({ analysisRunId: record.id })

    expect(result).toEqual({ status: 'succeeded' })
    expect(recordRunAuthor).toHaveBeenCalledWith(record.id, 'zodiac-rat', 'session-fresh')
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({
      id: 'io-1', ok: true, sessionId: 'session-fresh'
    }))
  })
})
