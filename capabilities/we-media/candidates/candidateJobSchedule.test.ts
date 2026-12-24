import { afterEach, describe, expect, it, vi } from 'vitest'

import { createJobRuntime } from '@platform/jobs'

import { weMediaCapabilityManifest } from '../capability.manifest'
import {
  WE_MEDIA_CANDIDATE_EXPIRY_JOB,
  WE_MEDIA_CANDIDATE_GATE_JOB,
  WE_MEDIA_CANDIDATE_PICK_JOB,
  WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB
} from '../contracts/candidateJobIds'
import { applyCandidateJobSchedules, candidatePickJobDefinition } from './candidateJobSchedule'

let runtime: ReturnType<typeof createJobRuntime> | undefined

afterEach(() => {
  runtime?.stopAll()
  runtime = undefined
})

describe('S4 候选作业调度：manual 定义必须 setSchedule 才能 enqueueManual', () => {
  it('applyCandidateJobSchedules 挂上 gate/expiry/pick/source-sync 四条定义；pick 是 manual', () => {
    const setSchedule = vi.fn()
    applyCandidateJobSchedules({ setSchedule } as never)
    expect(setSchedule.mock.calls.map(([definition]) => (definition as { id: string }).id)).toEqual([
      WE_MEDIA_CANDIDATE_GATE_JOB, WE_MEDIA_CANDIDATE_EXPIRY_JOB, WE_MEDIA_CANDIDATE_PICK_JOB,
      WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB
    ])
    expect(candidatePickJobDefinition()).toMatchObject({
      id: WE_MEDIA_CANDIDATE_PICK_JOB,
      owner: 'capability',
      capabilityId: 'we-media',
      handlerId: WE_MEDIA_CANDIDATE_PICK_JOB,
      audience: 'internal',
      trigger: { kind: 'manual' },
      concurrencyKey: WE_MEDIA_CANDIDATE_PICK_JOB
    })
  })

  it('manifest 声明了 pick job handler；真实 JobRuntime 注册 handler + apply 后可 enqueueManual 并跑起来', async () => {
    const declared = weMediaCapabilityManifest.jobs.find((job) => job.id === WE_MEDIA_CANDIDATE_PICK_JOB)
    expect(declared).toMatchObject({
      id: WE_MEDIA_CANDIDATE_PICK_JOB,
      handler: { module: './candidates/candidatePickJob.ts', export: 'handleCandidatePickJob' }
    })
    runtime = createJobRuntime()
    let ran = 0
    runtime.registerHandler(WE_MEDIA_CANDIDATE_PICK_JOB, async () => { ran += 1 })
    applyCandidateJobSchedules(runtime)
    const run = await runtime.enqueueManual(WE_MEDIA_CANDIDATE_PICK_JOB)
    const observed = await runtime.waitForRunTerminal(run.id, { timeoutMs: 1_000 })
    expect(observed.state).toBe('terminal')
    expect(ran).toBe(1)
  })
})
