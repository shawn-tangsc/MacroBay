import { describe, expect, it, vi } from 'vitest'

import type { JobRunRecord } from '@platform/jobs'

import { createAnalysisRunHousekeeping } from './analysisRunHousekeeping'
import { analysisRunJobIds } from './jobIds'

const JOB_IDS = analysisRunJobIds('market-intelligence')

/**
 * 账本行不许无声挂着（2026-11-30 事故）。
 *
 * 冻结作业一进门就被载荷白名单拒掉，而账本行停在 `queued`：界面没有结论、没有失败、也没有任何
 * 一处说它没在跑，两个多小时没人发现。作业自己失败时会当场回写（`registerAnalysisRunJobs`），
 * 但超时、进程消失这类连 catch 都到不了——这条 sweep 按作业表兜底。
 *
 * 判据只看两样：这条尝试在作业表里**终态失败/取消**，且账本行仍是 `queued`。还在排队/运行的不算，
 * 那正是「已排队」的正常含义。
 */
function terminalFreezeRun(attemptLedgerId: string): JobRunRecord {
  return {
    id: `job-${attemptLedgerId}`, definitionId: `analysis:${attemptLedgerId}`,
    handlerId: JOB_IDS.freezeSnapshot, owner: 'capability', capabilityId: 'market-intelligence',
    title: 'Freeze signal analysis snapshot', status: 'failed', trigger: { kind: 'manual' },
    payload: { eventGroupId: 'mi-eg-1', triggerKey: 'signal.market-state.sharp-move', attemptLedgerId },
    attempt: 1, maxAttempts: 1, createdAt: '2026-11-30T15:14:33.000Z',
    lastError: 'analysis-invalid-job-payload', logs: []
  }
}

function housekeeping(runs: readonly JobRunRecord[], rows: Map<string, { decision: string }>) {
  const skipped: Array<{ id: string; reasonCode: string }> = []
  const sweep = createAnalysisRunHousekeeping({
    isEnabled: async () => true,
    runs: { recover: vi.fn(), sweepStalled: vi.fn(() => []) } as never,
    // 假 runtime 也照真契约过滤：sweep 只问终态失败/取消，还在跑的作业不该被当成陈尸。
    jobIds: { freezeSnapshot: JOB_IDS.freezeSnapshot, run: JOB_IDS.run },
    jobRuntime: {
      listRuns: vi.fn((query?: { statuses?: readonly string[] }) =>
        runs.filter((run) => query?.statuses === undefined || query.statuses.includes(run.status)))
    } as never,
    ledger: {
      get: (id: string) => rows.get(id),
      skip: (id: string, reasonCode: string) => {
        const row = rows.get(id)
        if (row) rows.set(id, { ...row, decision: 'skipped' })
        skipped.push({ id, reasonCode })
      }
    }
  })
  return { sweep, skipped }
}

const context = () => ({ jobRunId: 'sweep-1', signal: new AbortController().signal, log: vi.fn(), progress: vi.fn() })

describe('the sweep that closes abandoned signal attempts', () => {
  it('marks a queued attempt skipped once its freeze job has terminally failed', async () => {
    const rows = new Map([['mi-ledger-1', { decision: 'queued' }]])
    const { sweep, skipped } = housekeeping([terminalFreezeRun('mi-ledger-1')], rows)

    await sweep.sweepStalledRuns({}, context() as never)

    expect(rows.get('mi-ledger-1')).toEqual({ decision: 'skipped' })
    // 具名原因：界面要从这里说清「排上了、但没跑成」，不是继续显示「已排队」。
    // 夹具的 lastError 是载荷非法 → 确定性失败，写永久码（旧混因码不再出现）。
    expect(skipped).toEqual([{ id: 'mi-ledger-1', reasonCode: 'signal-freeze-job-failed-permanent' }])
  })

  it('leaves a queued attempt alone while its job is still working', async () => {
    const rows = new Map([['mi-ledger-1', { decision: 'queued' }]])
    // 作业表里没有终态失败的记录（还在排队/运行），这条行就是正常的「已排队」。
    const { sweep, skipped } = housekeeping([{ ...terminalFreezeRun('mi-ledger-1'), status: 'running' }], rows)

    await sweep.sweepStalledRuns({}, context() as never)

    expect(rows.get('mi-ledger-1')).toEqual({ decision: 'queued' })
    expect(skipped).toEqual([])
  })

  it('does not touch an attempt that already reached a decision', async () => {
    // 作业失败但账本已经因为别的原因翻过（例如入队失败那条），sweep 只翻仍是 queued 的行。
    const rows = new Map([['mi-ledger-1', { decision: 'skipped' }]])
    const { sweep, skipped } = housekeeping([terminalFreezeRun('mi-ledger-1')], rows)

    await sweep.sweepStalledRuns({}, context() as never)

    expect(skipped).toEqual([])
  })
})
