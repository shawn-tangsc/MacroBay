/**
 * §9.42 自动判失败的守卫：两条结构信号、阈值边界、业务优先（已发布/成稿/已结算/待定 redo）。
 */
import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskFinish, GroupTaskLedger, GroupTaskRun, GroupTaskStepSpec, GroupTaskWorkflow } from './dshGroupTaskRuntime.ts'
import { GROUP_TASK_NO_PROGRESS_AUTO_FAIL_MS, groupTaskAutoFailOf } from './dshGroupTaskAutoFail.ts'
import {
  beginGroupTaskDeliveries,
  forgetGroupTaskSubmissionsForTest,
  noteGroupTaskTerminalBlock,
  noteSubmitRejected
} from './dshGroupTaskSubmissions.ts'

const WORK_KEY = 'postgen:自动失败测试 13:00:00@2026-12-26T05:00:00.000Z'
const specs: readonly GroupTaskStepSpec[] = [
  { actor: { id: 'bot-a', name: '巳蛇 · 新闻编辑部' }, deliverable: '初判：能不能出帖', minChars: 2 },
  { actor: { id: 'bot-b', name: '苍鳞 · 素材' }, deliverable: '素材单：七项', minChars: 2 }
]
const workflow = {
  workKeyPrefix: 'postgen',
  name: '自动失败测试',
  members: specs.map((spec) => spec.actor),
  steps: specs,
  goal: '测试'
} as const satisfies GroupTaskWorkflow
const snapshot: GroupTaskRun = Object.freeze({
  workKey: WORK_KEY,
  workflow,
  roomId: 'room-1',
  roomName: '自动失败测试 13:00:00',
  steps: [],
  ok: false,
  detail: '进行中',
  seconds: 0,
  nudges: 0,
  redos: 0,
  stuckAt: null
})

let cursor = 0
const begin = (): void => {
  cursor = 0
  beginGroupTaskDeliveries(WORK_KEY, specs, () => cursor)
}

const ledgerOf = (patch: Partial<GroupTaskLedger> = {}): GroupTaskLedger => ({
  actorKeyOf: () => 'snake',
  objectOf: () => '测试',
  stepsOf: () => [],
  finalOf: () => ({ status: 'failed', summary: '失败' }),
  ...patch
})

afterEach(() => { forgetGroupTaskSubmissionsForTest() })

describe('§9.42 自动判失败判据', () => {
  it('同一棒连续 3 次结构拒绝 → failed；2 次不触发；换棒从 1 重新计；空内容也计', () => {
    begin()
    const input = {
      workKey: WORK_KEY, lastActivityAt: 0, now: 0, speaking: false,
      waiting: specs[0], ledger: ledgerOf(), snapshot
    }
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    expect(groupTaskAutoFailOf(input)).toBeUndefined()
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    expect(groupTaskAutoFailOf(input)).toEqual({
      kind: 'failed',
      detail: '卡在初判：提交步骤名不被认可（连续 3 次被拒）',
      stuckAt: { who: specs[0]!.actor.name, step: '初判' }
    })
    cursor = 1
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'content-empty' })
    expect(groupTaskAutoFailOf({ ...input, waiting: specs[1] })).toBeUndefined()
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'content-empty' })
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'content-empty' })
    expect(groupTaskAutoFailOf({ ...input, waiting: specs[1] })).toEqual({
      kind: 'failed',
      detail: '卡在素材单：交付原文是空的（连续 3 次被拒）',
      stuckAt: { who: specs[1]!.actor.name, step: '素材单' }
    })
  })

  it('20 分钟无新交付且没人在写才触发；没到阈值或有在途 writing 不触发', () => {
    begin()
    const input = {
      workKey: WORK_KEY, lastActivityAt: 0, now: GROUP_TASK_NO_PROGRESS_AUTO_FAIL_MS - 1, speaking: false,
      waiting: specs[0], ledger: ledgerOf(), snapshot
    }
    expect(groupTaskAutoFailOf(input)).toBeUndefined()
    expect(groupTaskAutoFailOf({ ...input, now: GROUP_TASK_NO_PROGRESS_AUTO_FAIL_MS, speaking: true })).toBeUndefined()
    expect(groupTaskAutoFailOf({ ...input, now: GROUP_TASK_NO_PROGRESS_AUTO_FAIL_MS })).toEqual({
      kind: 'failed',
      detail: '卡在初判：20 分钟无新交付，没人在写',
      stuckAt: { who: specs[0]!.actor.name, step: '初判' }
    })
  })

  it('步骤已交齐等业务结算（没有等待的棒）时不自动判失败', () => {
    begin()
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    expect(groupTaskAutoFailOf({
      workKey: WORK_KEY, lastActivityAt: 0, now: GROUP_TASK_NO_PROGRESS_AUTO_FAIL_MS, speaking: false,
      waiting: undefined, ledger: ledgerOf(), snapshot
    })).toBeUndefined()
  })

  it('§9.42 A126 #4 平台确定性终态阻塞信号：配额用尽 / 工具预算被拒且重试仍拒自动 failed 具名', () => {
    const input = { workKey: WORK_KEY, lastActivityAt: 0, now: 0, speaking: true, waiting: specs[0], ledger: ledgerOf(), snapshot }
    begin()
    noteGroupTaskTerminalBlock({ workKey: WORK_KEY, code: 'quota-exhausted' })
    expect(groupTaskAutoFailOf(input)).toEqual({
      kind: 'failed', detail: '卡在初判：名额/配额已用尽', stuckAt: { who: specs[0]!.actor.name, step: '初判' }
    })
    noteGroupTaskTerminalBlock({ workKey: WORK_KEY, code: 'tool-budget-refused', reason: '工具预算被拒且重试仍拒（tool-budget-total）' })
    expect(groupTaskAutoFailOf(input)).toEqual({
      kind: 'failed', detail: '卡在初判：工具预算被拒且重试仍拒（tool-budget-total）', stuckAt: { who: specs[0]!.actor.name, step: '初判' }
    })
  })

  it('业务优先：已发布/成稿 finish 返回业务成功；已结算/giveUp/待定 redo/提前结束不改成 failed', () => {
    begin()
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    noteSubmitRejected({ workKey: WORK_KEY, reason: 'step-not-expected' })
    const base = { workKey: WORK_KEY, lastActivityAt: 0, now: 0, speaking: false, waiting: specs[0], snapshot }
    const finish: GroupTaskFinish = { status: 'succeeded', detail: '已发布' }
    expect(groupTaskAutoFailOf({ ...base, ledger: ledgerOf({ finish: () => finish }) })).toEqual({ kind: 'finish', finish })
    expect(groupTaskAutoFailOf({ ...base, ledger: ledgerOf({ settled: () => ({ settled: true }) }) })).toBeUndefined()
    expect(groupTaskAutoFailOf({ ...base, ledger: ledgerOf({ settled: () => ({ settled: false, giveUp: true, reason: '业务认输' }) }) })).toBeUndefined()
    expect(groupTaskAutoFailOf({ ...base, ledger: ledgerOf({ settled: () => ({ settled: false, redo: 0, reason: '退回' }) }) })).toBeUndefined()
    expect(groupTaskAutoFailOf({ ...base, ledger: ledgerOf({ settledEarly: () => true }) })).toBeUndefined()
  })
})
