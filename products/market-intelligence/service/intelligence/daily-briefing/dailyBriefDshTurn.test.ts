import { describe, expect, it } from 'vitest'

import { readDshTurn, readDshTurnWithDeadline, type DshSessionEvent } from './dailyBriefDshTurn'

/**
 * DSH 回合终态判据（2026-12-05）：结构信号 `turn/end`，不是「静默几秒」。
 * 事件形状取自真会话日志（`session.v4.jsonl.zstd` 里 `turn/start` / `assistant/message` / `turn/end`）。
 */
const start = (turn: number): DshSessionEvent => ({ type: 'turn/start', seq: turn * 10, data: { turn } })
const say = (turn: number, text: string, seq = turn * 10 + 1): DshSessionEvent =>
  ({ type: 'assistant/message', seq, data: { turn, message: { role: 'assistant', content: [{ type: 'text', text }] } } })
const end = (turn: number, kind = 'completed'): DshSessionEvent =>
  ({ type: 'turn/end', seq: turn * 10 + 9, data: { turn, reason: { kind } } })
const tool = (turn: number, name: string): DshSessionEvent =>
  ({ type: 'tool/call', seq: turn * 10 + 2, data: { turn, name, callId: `call-${name}` } })

describe('DSH 回合终态', () => {
  it('waits for turn/end of OUR turn — the previous turn’s ending does not count', () => {
    // 上一轮的结尾先到：拿到它绝不能收工，否则会把上一轮的文本当成这一轮的。
    expect(readDshTurn({ events: [end(7), start(8), say(8, '这一轮的话')], afterTurn: 7 }))
      .toEqual({ state: 'running', turn: 8 })
    expect(readDshTurn({ events: [end(7), start(8), say(8, '这一轮的话'), end(8)], afterTurn: 7 }))
      .toEqual({ state: 'completed', turn: 8, text: '这一轮的话', toolCalls: [] })
  })

  it('takes only this turn’s assistant text and tool calls', () => {
    const outcome = readDshTurn({
      events: [
        say(7, '上一轮的旧话'), end(7),
        start(8), tool(8, 'get_daily_pulse'), say(8, '第一段'), say(8, '第二段'), end(8)
      ],
      afterTurn: 7
    })
    expect(outcome).toMatchObject({ state: 'completed', turn: 8, text: '第一段\n第二段' })
    if (outcome.state !== 'completed') return
    expect(outcome.toolCalls).toEqual([{ name: 'get_daily_pulse', callId: 'call-get_daily_pulse' }])
  })

  it('maps reason.kind=error to a named failure, never to a success with empty text', () => {
    expect(readDshTurn({ events: [start(9), end(9, 'error')], afterTurn: 8 }))
      .toEqual({ state: 'failed', turn: 9, reason: 'error' })
  })

  it('is "running" until the turn starts, and times out on the wall clock — not on silence', () => {
    // 还没看到 turn/start：即便已经有一条 assistant 文本，也不许当成结果。
    expect(readDshTurn({ events: [say(9, '半句')], afterTurn: 8 })).toEqual({ state: 'running' })
    const running = readDshTurnWithDeadline({ events: [start(9), say(9, '半句')], afterTurn: 8, now: 1000, deadline: 5000 })
    expect(running).toMatchObject({ state: 'running' })
    expect(readDshTurnWithDeadline({ events: [start(9), say(9, '半句')], afterTurn: 8, now: 5000, deadline: 5000 }))
      .toEqual({ state: 'timed-out', turn: 9 })
  })

  it('keeps reasoning blocks out of the text (only text blocks are the answer)', () => {
    const event: DshSessionEvent = {
      type: 'assistant/message', data: { turn: 3, message: { content: [{ type: 'reasoning', text: '想一想' }, { type: 'text', text: '答案' }] } }
    }
    expect(readDshTurn({ events: [start(3), event, end(3)], afterTurn: 2 }))
      .toMatchObject({ state: 'completed', text: '答案' })
  })
})
