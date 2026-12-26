import { describe, expect, it, vi } from 'vitest'

import type { AnalysisPromptSpec } from '../contracts/hooks'
import { buildAuthorMessages } from './authorMessages'

const SPEC: AnalysisPromptSpec = {
  profileId: 'daily-strategy',
  promptVersion: 'daily-strategy@1',
  outputSchemaVersion: 1,
  sections: [{ id: 'shape', text: '按契约写 strategyCall' }],
  outputContract: '{"strategyCall":{"schemaVersion":1}}'
}

function runInput(input: Readonly<{
  triggerKey: string
  promptSpec?: AnalysisPromptSpec
  isSessionOpenRun?: boolean
  previousSessionOf?: ReturnType<typeof vi.fn>
}> = { triggerKey: 'schedule.daily.open' }) {
  const captured: unknown[] = []
  const previousSessionOf = input.previousSessionOf ?? vi.fn(() => ({ triggerKey: 'schedule.asia.open', asOf: '2026-12-25T00:00:00.000Z', readings: [] }))
  const buildMessages = vi.fn((payload: unknown) => {
    captured.push(payload)
    return [{ role: 'user' as const, content: 'x' }]
  })
  const messages = buildAuthorMessages({
    runRecord: { id: 'run-1', triggerKey: input.triggerKey, queuedAt: '2026-12-26T00:00:05.000Z', moduleId: null } as never,
    authorInvocation: { buildMessages: buildMessages as never },
    frozen: { withChange: { asOf: '2026-12-25T23:55:00.000Z', facts: [], evidenceRefs: [] } } as never,
    context: { isSessionOpenRun: input.isSessionOpenRun ?? false },
    deps: {
      repository: { listRuns: () => [], getSnapshot: () => undefined },
      timeZone: () => 'Asia/Shanghai'
    } as never,
    roleForTrigger: () => ({ zodiacKey: 'scheduledOpen' } as never),
    previousSessionOf: previousSessionOf as never,
    ...(input.promptSpec === undefined ? {} : { promptSpec: input.promptSpec })
  })
  expect(messages).toHaveLength(1)
  return { payload: captured[0] as Record<string, unknown>, previousSessionOf }
}

describe('DSH 作者任务消息：promptSpec 透传与旧 previousSession 边界', () => {
  it('新档 profileId / outputContract / sections 透传给 buildAnalysisTaskMessages；新档不注入旧 previousSession', () => {
    const { payload, previousSessionOf } = runInput({ triggerKey: 'schedule.daily.open', promptSpec: SPEC })
    expect(payload.task).toMatchObject({ profileId: 'daily-strategy', trigger: 'schedule.daily.open' })
    expect(payload.outputContract).toBe(SPEC.outputContract)
    expect(payload.sections).toEqual(SPEC.sections)
    expect(payload.previousSession).toBeUndefined()
    expect(previousSessionOf).not.toHaveBeenCalled()
  })

  it('旧 session-open 仍注入 previousSession；没有 promptSpec 时不传新字段', () => {
    const { payload, previousSessionOf } = runInput({
      triggerKey: 'schedule.asia.open', isSessionOpenRun: true, promptSpec: SPEC
    })
    expect(payload.previousSession).toBeDefined()
    expect(previousSessionOf).toHaveBeenCalledTimes(1)

    const legacy = runInput({ triggerKey: 'schedule.asia.open', isSessionOpenRun: true })
    expect(legacy.payload.outputContract).toBeUndefined()
    expect(legacy.payload.sections).toBeUndefined()
    expect((legacy.payload.task as { profileId?: string }).profileId).toBeUndefined()
  })
})
