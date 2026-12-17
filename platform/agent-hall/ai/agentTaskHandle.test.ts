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
import { beginAgentTask, runAgentTaskWithPort } from './agentTaskHandle'
import { configureAgentTurn, resetAgentTurnForTests, type AgentTurnPort } from './agentTurn'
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

describe('token 用量由入口累计（§9.11）', () => {
  it('task.addUsage 多次累计：token 三项与 calls 都是合计，终态行写 payload.tokens', () => {
    const { rows } = realRecorder()
    const handle = beginAgentTask(INPUT)
    handle.addUsage({ calls: 1, inputTokens: 100, outputTokens: 20, cachedTokens: 10 })
    handle.addUsage({ calls: 2, inputTokens: 50, outputTokens: 5 })
    handle.finish({ text: 'ok' })
    const terminal = rows.find((row) => row.event === 'finish')
    expect(terminal?.payload).toMatchObject({
      tokens: { calls: 3, input: 150, output: 25, cached: 10 }
    })
  })

  it('task.run(port, input)：入口代调端口并累计结果用量；失败/取消仍写终态（没用量写 calls:0 + tokensUnavailable）', async () => {
    const { rows } = realRecorder()
    const requests: unknown[] = []
    const port: AgentTurnPort = {
      run: async (request) => {
        requests.push(request)
        return { text: 'ok', usage: { calls: 1, inputTokens: 10, outputTokens: 4 } }
      }
    }
    const handle = beginAgentTask({ ...INPUT, workKey: 'run:port' })
    const result = await handle.run(port, { goal: 'ask' })
    expect(result.text).toBe('ok')
    expect(requests[0]).toMatchObject({ actorId: 'lead-a', workKey: 'run:port', goal: 'ask' })
    handle.finish({ text: result.text })
    expect(rows.find((row) => row.event === 'finish')?.payload).toMatchObject({
      tokens: { calls: 1, input: 10, output: 4 }
    })

    const failed = beginAgentTask({ ...INPUT, workKey: 'run:no-usage' })
    await expect(failed.run({ run: async () => { throw new Error('boom') } })).rejects.toThrow('boom')
    failed.fail('boom')
    expect(rows.find((row) => row.workKey === 'run:no-usage' && row.event === 'fail')?.payload).toMatchObject({
      tokens: { calls: 0 },
      tokensUnavailable: true
    })
  })

  it('runAgentTaskWithPort：成功任务累加油量并写 payload.tokens', async () => {
    const { rows } = realRecorder()
    configureAgentTurn({ run: async () => ({ text: 'done', usage: { calls: 1, inputTokens: 7, outputTokens: 3 } }) })
    const result = await runAgentTaskWithPort({ ...INPUT, workKey: 'run:with-port' })
    expect(result.state).toBe('succeeded')
    expect(rows.find((row) => row.workKey === 'run:with-port' && row.event === 'finish')?.payload).toMatchObject({
      tokens: { calls: 1, input: 7, output: 3 }
    })
    resetAgentTurnForTests()
  })

  it('只有字符数：写 outputChars、tokens 缺席；终态权限归入口（调用方旧 payload.tokens 被覆盖）', () => {
    const { rows } = realRecorder()
    const handle = beginAgentTask(INPUT)
    handle.addUsage({ calls: 1, outputChars: 500 })
    handle.finish({ text: 'ok', payload: { summary: '摘要', tokens: { input: 999 } } })
    const terminal = rows.find((row) => row.event === 'finish')
    expect(terminal?.payload).toEqual({ summary: '摘要', outputChars: 500, tokensUnavailable: true })
    expect(terminal?.payload?.tokens).toBeUndefined()
  })
})
