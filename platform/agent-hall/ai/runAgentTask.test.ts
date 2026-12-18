/**
 * 转发留痕的判据（设计 §9.7.2/§9.7.3）：调一次就自动有开始+完成两行，调用方一行都不写；
 * 失败/超时/取消各自落对状态；子派发落 handoff + 接手 start；崩溃收口只收旧进程。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { configureAgentTurn, resetAgentTurnForTests, type AgentTurnRequest } from './agentTurn'
import { configureAgentTaskRecorderForTests, runAgentTask } from './runAgentTask'
import { reconcileOpenAgentTasks } from './reconcileAgentTasks'
import {
  configureWorkRecordRuntime,
  resetWorkRecordRuntimeForTests,
  type WorkRecordInputWithoutMechanics,
  type WorkRecordStorePort
} from '../runtime/records'

type Written = WorkRecordInputWithoutMechanics & Readonly<{ revision: number }>

function installRecorder(): { written: Written[] } {
  const written: Written[] = []
  const versions = new Map<string, number>()
  const record = (input: WorkRecordInputWithoutMechanics): { state: 'written'; revision: number; seq: number } => {
    const revision = (versions.get(input.workKey) ?? 0) + 1
    versions.set(input.workKey, revision)
    written.push({ ...input, revision })
    return { state: 'written', revision, seq: written.length }
  }
  configureAgentTaskRecorderForTests({ write: record, versioned: record, now: () => '2026-12-17T10:00:00.000Z' })
  return { written }
}

beforeEach(() => {
  configureAgentTaskRecorderForTests(null)
  resetAgentTurnForTests()
  resetWorkRecordRuntimeForTests()
})

const INPUT = { actorId: 'lead-a', workKey: 'task-1', titleKey: 'title.key', goal: 'do the thing' }

describe('runAgentTask 自动留痕', () => {
  it('成功：开始 + 完成两行，状态由结果映射，调用方不写 recordWork；用量写成 payload.tokens', async () => {
    const { written } = installRecorder()
    configureAgentTurn({ run: async () => ({ text: 'done', usage: { calls: 1, inputTokens: 120, outputTokens: 30, cachedTokens: 40 } }) })
    const result = await runAgentTask(INPUT)
    expect(result).toMatchObject({ state: 'succeeded', text: 'done' })
    expect(written.map((row) => row.event)).toEqual(['start', 'finish'])
    expect(written[0]).toMatchObject({ actorId: 'lead-a', workKey: 'task-1', revision: 1 })
    expect(written[1]).toMatchObject({ revision: 2, payload: { tokens: { calls: 1, input: 120, output: 30, cached: 40 } } })
    expect(written[1]?.payload?.usage).toBeUndefined()
  })

  it('失败/超时/取消终态也写用量：没拿到用量时写 calls:0 + tokensUnavailable（不补 0）', async () => {
    const { written } = installRecorder()
    configureAgentTurn({ run: async () => { throw new Error('boom') } })
    await runAgentTask(INPUT)
    configureAgentTurn({ run: () => new Promise(() => undefined) })
    await runAgentTask({ ...INPUT, timeoutMs: 5 })
    const controller = new AbortController()
    configureAgentTurn({
      run: (request) => new Promise((_resolve, reject) => request.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
    })
    setTimeout(() => controller.abort(), 1)
    await runAgentTask({ ...INPUT, signal: controller.signal })
    for (const event of ['fail', 'stop']) {
      const terminal = written.find((row) => row.event === event && row.payload?.tokens !== undefined)
      expect(terminal?.payload).toMatchObject({ tokens: { calls: 0 }, tokensUnavailable: true })
    }
  })

  it('只有字符数可得的调用：写 outputChars，tokens 缺席（字符数绝不冒充 token）', async () => {
    const { written } = installRecorder()
    configureAgentTurn({ run: async () => ({ text: 'ok', usage: { calls: 1, outputChars: 3456 } }) })
    await runAgentTask(INPUT)
    expect(written[1]?.payload).toEqual({ tokensUnavailable: true, outputChars: 3456 })
    expect(written[1]?.payload?.tokens).toBeUndefined()
  })

  it('onStep：每个步骤一行 update（版本递增）', async () => {
    const { written } = installRecorder()
    configureAgentTurn({
      run: async (request: AgentTurnRequest) => {
        request.onStep?.({ labelKey: 'step.one' })
        request.onStep?.({ labelKey: 'step.two', payload: { n: 2 } })
        return { text: 'ok' }
      }
    })
    await runAgentTask(INPUT)
    expect(written.map((row) => row.event)).toEqual(['start', 'update', 'update', 'finish'])
    expect(written[1]?.titleKey).toBe('step.one')
    expect(written[2]?.payload).toEqual({ n: 2 })
  })

  it('抛错 → fail；超时 → fail 且结果说 timeout；取消 → stop', async () => {
    installRecorder()
    configureAgentTurn({
      run: async () => {
        throw new Error('boom')
      }
    })
    expect(await runAgentTask(INPUT)).toMatchObject({ state: 'failed', reason: 'boom' })

    configureAgentTurn({ run: () => new Promise(() => undefined) })
    expect(await runAgentTask({ ...INPUT, timeoutMs: 5 })).toMatchObject({ state: 'timeout' })

    const controller = new AbortController()
    configureAgentTurn({
      run: (request) =>
        new Promise((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
    })
    setTimeout(() => controller.abort(), 1)
    expect(await runAgentTask({ ...INPUT, signal: controller.signal })).toMatchObject({ state: 'aborted' })
  })

  it('子派发：先 handoff（交给谁），再接手方 start（acceptedFrom + parentRevision）', async () => {
    const { written } = installRecorder()
    configureAgentTurn({
      run: async (request) => {
        request.onDispatch?.({ to: 'deputy-a', goal: 'sub', labelKey: 'handoff.key' })
        return { text: 'ok' }
      }
    })
    await runAgentTask(INPUT)
    const events = written.map((row) => row.event)
    expect(events).toEqual(['start', 'handoff', 'start', 'finish'])
    expect(written[1]).toMatchObject({ handoff: { to: 'deputy-a' } })
    expect(written[2]).toMatchObject({ actorId: 'deputy-a', acceptedFrom: 'lead-a', parentRevision: 2 })
  })
})

describe('reconcileOpenAgentTasks 崩溃收口', () => {
  function installPort(rows: ReadonlyArray<{
    workKey: string
    actorId: string
    revision: number
    recordedAt: string
    titleKey: string
    titleParams?: Readonly<Record<string, string | number | boolean | null>>
    detailRef?: Readonly<Record<string, unknown>>
  }>) {
    const written: Array<WorkRecordInputWithoutMechanics & Readonly<{ revision: number }>> = []
    const port: WorkRecordStorePort = {
      latestOf: (workKey) => {
        const found = written.filter((row) => row.workKey === workKey)
        return found.length === 0 ? undefined : { revision: found.length }
      },
      append: (input) => {
        written.push({
          workKey: input.workKey,
          actorId: input.actorKey,
          event: input.event,
          occurredAt: input.occurredAt,
          titleKey: input.titleKey,
          revision: input.revision
        })
        return written.length
      },
      hasRowAt: () => false,
      hasTerminalRow: () => false,
      transaction: (run) => run(),
      openRunningBefore: () => rows
    }
    configureWorkRecordRuntime(port)
    return { written }
  }

  it('outcomeOf 查得到真实终态：按真实终态补（成功→finish、失败→fail），查不到才 stopped-unknown', () => {
    const written: Array<Record<string, unknown>> = []
    const port: WorkRecordStorePort = {
      latestOf: () => undefined,
      append: (input) => {
        written.push(input)
        return written.length
      },
      hasRowAt: () => false,
      hasTerminalRow: () => false,
      transaction: (run) => run(),
      outcomeOf: (workKey) =>
        workKey === 'old-ok' ? 'succeeded' : workKey === 'old-bad' ? 'failed' : undefined,
      openRunningBefore: () => [
        { workKey: 'old-ok', actorId: 'lead-a', revision: 1, recordedAt: '2026-12-17T09:00:00.000Z', titleKey: 'k' },
        { workKey: 'old-bad', actorId: 'lead-a', revision: 1, recordedAt: '2026-12-17T09:00:01.000Z', titleKey: 'k' },
        { workKey: 'old-unknown', actorId: 'lead-a', revision: 1, recordedAt: '2026-12-17T09:00:02.000Z', titleKey: 'k' }
      ]
    }
    configureWorkRecordRuntime(port)
    reconcileOpenAgentTasks({ bootAt: '2026-12-17T10:00:00.000Z' })
    expect(written.map((row) => [row.workKey, row.event])).toEqual([
      ['old-ok', 'finish'],
      ['old-bad', 'fail'],
      ['old-unknown', 'stop']
    ])
    // 查不到的那条明说不知道，不许编成成功。
    expect(written[2]?.payload).toEqual({ reason: 'startup-reconciled-unknown' })
  })

  it('只收旧进程残留：早于 bootAt 的补 stop，本进程内的一律不碰', () => {
    const { written } = installPort([
      { workKey: 'old-task', actorId: 'lead-a', revision: 1, recordedAt: '2026-12-17T09:00:00.000Z', titleKey: 'k' },
      { workKey: 'live-task', actorId: 'lead-b', revision: 1, recordedAt: '2026-12-17T10:00:01.000Z', titleKey: 'k' }
    ])
    const result = reconcileOpenAgentTasks({ bootAt: '2026-12-17T10:00:00.000Z' })
    expect(result).toEqual({ stopped: 1, skipped: 1 })
    expect(written.map((row) => row.workKey)).toEqual(['old-task'])
    // 写的是 stop，不是 fail：进程没了不等于任务失败。
    expect(written[0]?.event).toBe('stop')
  })

  it('补记行带上原行的 titleParams 与 detailRef，payload 语义不变', () => {
    const written: Array<Record<string, unknown>> = []
    const port: WorkRecordStorePort = {
      latestOf: () => undefined,
      append: (input) => {
        written.push(input)
        return written.length
      },
      hasRowAt: () => false,
      hasTerminalRow: () => false,
      transaction: (run) => run(),
      outcomeOf: () => 'succeeded',
      openRunningBefore: () => [{
        workKey: 'old-live',
        actorId: 'lead-a',
        revision: 2,
        recordedAt: '2026-12-17T09:00:00.000Z',
        titleKey: 'k',
        titleParams: { object: '关于〈未羊 · 资金面〉的帖子' },
        detailRef: { groupName: '巳蛇 · 生成帖子', roomId: 'room-1' }
      }]
    }
    configureWorkRecordRuntime(port)
    reconcileOpenAgentTasks({ bootAt: '2026-12-17T10:00:00.000Z' })
    expect(written[0]).toMatchObject({
      workKey: 'old-live',
      event: 'finish',
      titleParams: { object: '关于〈未羊 · 资金面〉的帖子' },
      detailRef: { groupName: '巳蛇 · 生成帖子', roomId: 'room-1' },
      payload: { reconciled: true, outcome: 'succeeded' }
    })
  })
})
