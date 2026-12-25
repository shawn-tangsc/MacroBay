import { afterEach, describe, expect, it, vi } from 'vitest'

import { createJobRuntime } from '@platform/jobs'

import { weMediaCapabilityManifest } from '../capability.manifest'
import {
  WE_MEDIA_CANDIDATE_EXPIRY_JOB,
  WE_MEDIA_CANDIDATE_GATE_JOB,
  WE_MEDIA_CANDIDATE_SCORE_JOB,
  WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB,
  WE_MEDIA_CANDIDATE_TIMELINESS_JOB
} from '../contracts/candidateJobIds'
import { applyCandidateJobSchedules } from './candidateJobSchedule'

let runtime: ReturnType<typeof createJobRuntime> | undefined

afterEach(() => {
  runtime?.stopAll()
  runtime = undefined
})

describe('候选作业调度：manual 定义必须 setSchedule 才能 enqueueManual', () => {
  it('§9.37 applyCandidateJobSchedules 挂上 gate/expiry/source-sync 与 manual 的 score/timeliness（旧 pick job 已退休）', () => {
    const setSchedule = vi.fn()
    applyCandidateJobSchedules({ setSchedule } as never)
    const ids = setSchedule.mock.calls.map(([definition]) => (definition as { id: string }).id)
    expect(ids).toEqual([
      WE_MEDIA_CANDIDATE_GATE_JOB, WE_MEDIA_CANDIDATE_EXPIRY_JOB, WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB,
      WE_MEDIA_CANDIDATE_SCORE_JOB, WE_MEDIA_CANDIDATE_TIMELINESS_JOB
    ])
    const byId = new Map(setSchedule.mock.calls.map(([definition]) => [(definition as { id: string }).id, definition as { trigger: { kind: string } }]))
    expect(byId.get(WE_MEDIA_CANDIDATE_SCORE_JOB)?.trigger).toEqual({ kind: 'manual' })
    expect(byId.get(WE_MEDIA_CANDIDATE_TIMELINESS_JOB)?.trigger).toEqual({ kind: 'manual' })
    expect(ids).not.toContain('we-media.candidate-pick')
    expect(weMediaCapabilityManifest.jobs.some((job) => job.id === 'we-media.candidate-pick')).toBe(false)
  })

  it('manifest 声明了 gate job handler；真实 JobRuntime 注册 handler + apply 后可 enqueueManual 并跑起来', async () => {
    const declared = weMediaCapabilityManifest.jobs.find((job) => job.id === WE_MEDIA_CANDIDATE_GATE_JOB)
    expect(declared).toMatchObject({
      id: WE_MEDIA_CANDIDATE_GATE_JOB,
      handler: { module: './candidates/candidateGateJob.ts', export: 'handleCandidateGateJob' }
    })
    runtime = createJobRuntime()
    let ran = 0
    runtime.registerHandler(WE_MEDIA_CANDIDATE_GATE_JOB, async () => { ran += 1 })
    applyCandidateJobSchedules(runtime)
    const run = await runtime.enqueueManual(WE_MEDIA_CANDIDATE_GATE_JOB)
    const observed = await runtime.waitForRunTerminal(run.id, { timeoutMs: 1_000 })
    expect(observed.state).toBe('terminal')
    expect(ran).toBe(1)
  })
})
