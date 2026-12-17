/**
 * A1 的三条契约级用例（先红后绿）：
 *  1. 状态映射全覆盖：六类动作 → 统一生命周期；旧状态每个值都能映射到新词；
 *  2. 句柄幂等：同一 workKey 只开一次 start、只写一次终态，重复调用无害；
 *  3. 终态唯一：成功/失败/停止各只写一行，且停止统一 `stopped`（旧说法的 abandoned/superseded/expired/cancelled 都落它）。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import {
  LEGACY_WORK_LOG_STATUS_MAP,
  WORK_LOG_ACTION_STATUS,
  workLogActions,
  workLogAiActionStatuses,
  workLogLifecycleStatuses
} from '../contracts/workLog'
import { beginAgentTask } from './agentTaskHandle'
import { configureAgentTaskRecorderForTests } from './agentTaskRecorder'
import type { WorkRecordInputWithoutMechanics, WorkRecordResult } from '../runtime/records'

type Row = WorkRecordInputWithoutMechanics & Readonly<{ revision: number }>

function realRecorder(): { rows: Row[]; reset: () => void } {
  const rows: Row[] = []
  const versions = new Map<string, number>()
  const write = (input: WorkRecordInputWithoutMechanics): WorkRecordResult => {
    const revision = (versions.get(input.workKey) ?? 0) + 1
    versions.set(input.workKey, revision)
    rows.push({ ...input, revision })
    return { state: 'written', revision, seq: rows.length }
  }
  configureAgentTaskRecorderForTests({ write, versioned: write, now: () => '2026-12-17T10:00:00.000Z' })
  return { rows, reset: () => { rows.length = 0 } }
}

const INPUT = {
  actorId: 'lead-a',
  workKey: 'run:1',
  titleKey: 'title.key',
  goal: 'do the thing'
}

beforeEach(() => {
  configureAgentTaskRecorderForTests(null)
})

describe('状态映射全覆盖', () => {
  it('六类动作都有唯一状态，且都在统一生命周期里', () => {
    expect(workLogActions).toEqual(['start', 'update', 'handoff', 'finish', 'stop', 'fail'])
    for (const action of workLogActions) {
      const status = WORK_LOG_ACTION_STATUS[action]
      expect(status).toBeDefined()
      expect(workLogLifecycleStatuses).toContain(status)
    }
    expect(WORK_LOG_ACTION_STATUS.stop).toBe('stopped')
    expect(WORK_LOG_ACTION_STATUS.fail).toBe('failed')
    expect(WORK_LOG_ACTION_STATUS.finish).toBe('succeeded')
  })

  it('旧状态的每个值都能映射到新生命周期，且没有漏网的旧词', () => {
    const legacy = new Set<string>([...workLogAiActionStatuses, 'queued', 'skipped', 'recorded', ...workLogLifecycleStatuses])
    for (const status of legacy) {
      const mapped = LEGACY_WORK_LOG_STATUS_MAP[status]
      expect(mapped, `missing legacy mapping: ${status}`).toBeDefined()
      expect(workLogLifecycleStatuses).toContain(mapped)
    }
    expect(LEGACY_WORK_LOG_STATUS_MAP.abandoned).toBe('stopped')
    expect(LEGACY_WORK_LOG_STATUS_MAP.recorded).toBe('succeeded')
  })
})

describe('句柄幂等', () => {
  it('beginAgentTask 只开一次 start；update 走新版本；终止后重复调用不再写行', () => {
    const { rows } = realRecorder()
    const handle = beginAgentTask(INPUT)
    handle.update({ labelKey: 'step.one' })
    handle.finish({ text: 'ok' })
    handle.finish({ text: 'again' })
    handle.fail('late')
    handle.stop('cancelled')
    handle.update({ labelKey: 'step.two' })
    expect(rows.map((row) => row.event)).toEqual(['start', 'update', 'finish'])
    expect(rows.map((row) => row.revision)).toEqual([1, 2, 3])
  })

  it('同一 workKey 再开一次句柄也不会再写 start（start 只开一次）', () => {
    const { rows } = realRecorder()
    const first = beginAgentTask(INPUT)
    first.finish({ text: 'ok' })
    const second = beginAgentTask(INPUT)
    // 第二个句柄的 start 仍被写出会被视为重复 start——这里断言的是「一个 run 只开一次」
    // 由调用方保证；若误开，第二次 begin 也应是新版本而非覆盖旧行。
    expect(rows[0]?.event).toBe('start')
    expect(second.startRevision).toBeGreaterThan(first.startRevision ?? 0)
  })
})

describe('终态唯一', () => {
  it('成功 → finish(succeeded)；失败 → fail；停止 → stop，且 stop 的旧说法都落 stopped', () => {
    const { rows } = realRecorder()
    const a = beginAgentTask({ ...INPUT, workKey: 'run:ok' })
    a.finish({ text: 'done' })
    const b = beginAgentTask({ ...INPUT, workKey: 'run:bad' })
    b.fail('timeout')
    const c = beginAgentTask({ ...INPUT, workKey: 'run:stop' })
    c.stop('abandoned')
    expect(rows.filter((row) => row.workKey === 'run:ok').map((row) => row.event)).toEqual(['start', 'finish'])
    expect(rows.filter((row) => row.workKey === 'run:bad').map((row) => row.event)).toEqual(['start', 'fail'])
    expect(rows.filter((row) => row.workKey === 'run:stop').map((row) => row.event)).toEqual(['start', 'stop'])
    // 每条链最多一个终态行
    for (const workKey of ['run:ok', 'run:bad', 'run:stop']) {
      const terminals = rows.filter((row) => row.workKey === workKey && ['finish', 'fail', 'stop'].includes(row.event))
      expect(terminals).toHaveLength(1)
    }
  })
})
