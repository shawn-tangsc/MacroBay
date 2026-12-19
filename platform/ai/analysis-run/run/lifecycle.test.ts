import { describe, expect, it, vi } from 'vitest'

import { claimAnalysisRun, runAnalysisLifecycle } from './lifecycle'
import type { AnalysisRun } from '../contracts/analysisRun'

const run = (id: string): AnalysisRun => ({
  id,
  schemaVersion: 1,
  analysisKind: 'market',
  eventGroupId: 'group-1',
  snapshotId: 'snapshot-1',
  snapshotHash: 'hash-1',
  analysisPhase: 'initial',
  triggerKey: 'manual.refresh',
  idempotencyKey: 'key-1',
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
  queuedAt: '2026-01-01T00:00:00.000Z',
  startedAt: null,
  completedAt: null
})

describe('running lifecycle', () => {
  it('认领成功才进入活动条；未认领不调 onBeginActivity', () => {
    const onBeginActivity = vi.fn()
    expect(claimAnalysisRun({
      run: run('run-1'),
      startedAt: '2026-01-01T00:00:00.000Z',
      claimRun: () => false,
      onBeginActivity
    })).toBe(false)
    expect(onBeginActivity).not.toHaveBeenCalled()

    expect(claimAnalysisRun({
      run: run('run-1'),
      startedAt: '2026-01-01T00:00:00.000Z',
      claimRun: (id, startedAt, onClaimed) => {
        expect(id).toBe('run-1')
        expect(startedAt).toBe('2026-01-01T00:00:00.000Z')
        onClaimed?.()
        return true
      },
      onBeginActivity
    })).toBe(true)
    expect(onBeginActivity).toHaveBeenCalledOnce()
  })

  it('找不到运行直接返回缺失结果，不进作者车道', async () => {
    const runClaimed = vi.fn()
    const result = await runAnalysisLifecycle({ analysisRunId: 'missing' }, {
      getRun: () => undefined,
      runClaimed,
      missingRunResult: (id) => ({ id, status: 'missing' })
    })
    expect(result).toEqual({ id: 'missing', status: 'missing' })
    expect(runClaimed).not.toHaveBeenCalled()
  })

  it('作者有会话车道时，runClaimed 在车道内执行并拿到 laneHeld=true', async () => {
    const seen: boolean[] = []
    const result = await runAnalysisLifecycle({ analysisRunId: 'run-1' }, {
      getRun: (id) => id === 'run-1' ? run(id) : undefined,
      authorFor: () => ({
        runInConversationLane: async <T,>(_workKey: string, task: () => Promise<T>): Promise<T> => task()
      }),
      runClaimed: async (_input, record, author, laneHeld) => {
        expect(record.id).toBe('run-1')
        expect(author).toBeDefined()
        seen.push(laneHeld)
        return 'ok'
      },
      missingRunResult: () => 'missing'
    })
    expect(result).toBe('ok')
    expect(seen).toEqual([true])
  })
})
