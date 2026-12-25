import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'

import { readDshRoomUsage, readDshRoomUsageDetail, readDshRunUsages, readDshSessionPendingToolCalls, readDshSessionUsage } from './dshRunUsage'

/** 每一行一个 zstd 帧：DSH 的会话文件就是多帧拼接，Node 一次只解第一帧。 */
function writeSession(home: string, sessionId: string, events: readonly unknown[]): string {
  const dir = join(home, 'sessions', 'ws', sessionId)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'session.v4.jsonl.zstd')
  const frames = events.map((event) => zstdCompressSync(Buffer.from(`${JSON.stringify(event)}\n`)))
  writeFileSync(file, Buffer.concat(frames))
  return file
}

const turn = (turnNumber: number) => ({ type: 'turn/start', data: { turn: turnNumber } })
const task = (rpcId: string) => ({
  type: 'user/message',
  data: { message: { source: { kind: 'user', rpcId }, content: [{ type: 'text', text: '任务' }] } }
})
const injected = () => ({ type: 'user/message', data: { message: { content: [{ type: 'text', text: '提醒' }] } } })
const splicedTask = (rpcId: string) => ({
  type: 'agent/inbox/spliced',
  data: { target: 'next-turn', start: 0, inserted: [{ source: { kind: 'user', rpcId }, content: [{ type: 'text', text: '任务' }] }] }
})
const answer = (turnNumber: number, step: number, usage: Record<string, unknown>) => ({
  type: 'assistant/message', data: { turn: turnNumber, step, usage }
})

const temps: string[] = []
function homeOf(): string {
  const home = mkdtempSync(join(tmpdir(), 'dsh-usage-'))
  temps.push(home)
  return home
}

afterEach(() => {
  // 临时目录交给系统回收；这里只保证每个用例独立。
  temps.length = 0
})

describe('DSH 会话日志里的真实 token 用量', () => {
  it('按 rpcId 归组：一单两次调用、第二次两步 → 两条，各自合计', () => {
    const home = homeOf()
    writeSession(home, 'session-monkey', [
      turn(1), task('analysis:mi-ar-run-1:1'),
      answer(1, 1, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 10 }),
      turn(2), task('analysis:mi-ar-run-1:2'),
      answer(2, 1, { inputTokens: 30, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }),
      injected(),
      answer(2, 2, { inputTokens: 7, outputTokens: 3, cacheReadTokens: 2, cacheWriteTokens: 0 })
    ])

    expect(readDshRunUsages('mi-ar-run-1', { dshHome: home, now: Date.now() })).toEqual([
      { input: 160, output: 20, cached: 50 },
      { input: 39, output: 8, cached: 2 }
    ])
  })

  it('文本调用（text:<runId>:…）也认；缓存字段没报时不出现', () => {
    const home = homeOf()
    writeSession(home, 'session-monkey', [
      turn(1), task('text:mi-ar-run-2:6:1765000000000'),
      answer(1, 1, { inputTokens: 9, outputTokens: 1, cacheReadTokens: 4, cacheWriteTokens: 0 })
    ])

    expect(readDshRunUsages('mi-ar-run-2', { dshHome: home, now: Date.now() })).toEqual([
      { input: 13, output: 1, cached: 4 }
    ])
  })

  it('同一会话里别的 run 不串账；未知 run 返回 undefined', () => {
    const home = homeOf()
    writeSession(home, 'session-monkey', [
      turn(1), task('analysis:mi-ar-a:1'), answer(1, 1, { inputTokens: 10, outputTokens: 2 }),
      turn(2), task('analysis:mi-ar-b:1'), answer(2, 1, { inputTokens: 20, outputTokens: 3 })
    ])

    expect(readDshRunUsages('mi-ar-a', { dshHome: home, now: Date.now() })).toEqual([{ input: 10, output: 2 }])
    expect(readDshRunUsages('mi-ar-b', { dshHome: home, now: Date.now() })).toEqual([{ input: 20, output: 3 }])
    expect(readDshRunUsages('mi-ar-c', { dshHome: home, now: Date.now() })).toBeUndefined()
  })

  it('新的 turn 没有 rpcId 时不把用量算到上一单头上', () => {
    const home = homeOf()
    writeSession(home, 'session-monkey', [
      turn(1), task('analysis:mi-ar-a:1'), answer(1, 1, { inputTokens: 10, outputTokens: 2 }),
      turn(2), injected(), answer(2, 1, { inputTokens: 999, outputTokens: 999 })
    ])

    expect(readDshRunUsages('mi-ar-a', { dshHome: home, now: Date.now() })).toEqual([{ input: 10, output: 2 }])
  })

  it('坏文件/没有 usage → undefined，不抛', () => {
    const home = homeOf()
    const dir = join(home, 'sessions', 'ws', 'session-bad')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.from('not zstd at all'))

    expect(readDshRunUsages('mi-ar-bad', { dshHome: home, now: Date.now() })).toBeUndefined()

    const home2 = homeOf()
    writeSession(home2, 'session-monkey', [
      turn(1), task('analysis:mi-ar-no-usage:1'), { type: 'assistant/message', data: { turn: 1, step: 1 } }
    ])
    expect(readDshRunUsages('mi-ar-no-usage', { dshHome: home2, now: Date.now() })).toBeUndefined()
  })

  it('只看最近写过的会话文件：过期文件不读', () => {
    const home = homeOf()
    const file = writeSession(home, 'session-old', [
      turn(1), task('analysis:mi-ar-old:1'), answer(1, 1, { inputTokens: 10, outputTokens: 2 })
    ])
    const old = new Date('2026-01-01T00:00:00Z')
    utimesSync(file, old, old)

    expect(readDshRunUsages('mi-ar-old', { dshHome: home, now: Date.now(), maxAgeMs: 60_000 })).toBeUndefined()
  })

  it('rpcId 挂在 agent/inbox/spliced 上（真实旧日志的形状）也认；turn/end 才清归属', () => {
    const home = homeOf()
    writeSession(home, 'session-monkey', [
      splicedTask('analysis:mi-ar-spliced:1'), turn(1),
      { type: 'user/message', data: { content: [{ type: 'text', text: '任务（不带 rpcId）' }] } },
      answer(1, 1, { inputTokens: 40, outputTokens: 4, cacheReadTokens: 10, cacheWriteTokens: 0 }),
      { type: 'turn/end', data: { turn: 1 } },
      turn(2),
      answer(2, 1, { inputTokens: 999, outputTokens: 999 })
    ])

    expect(readDshRunUsages('mi-ar-spliced', { dshHome: home, now: Date.now() })).toEqual([
      { input: 50, output: 4, cached: 10 }
    ])
  })
})

describe('按会话汇总整段任务的用量（群房间）', () => {
  it('群房间整段日志里所有带 usage 的 assistant/message 都归这一单，不要求 rpcId 前缀', () => {
    const home = homeOf()
    writeSession(home, 'room-1', [
      turn(1),
      { type: 'user/message', data: { message: { content: [{ type: 'text', text: '开场' }] } } },
      answer(1, 1, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 10 }),
      turn(2),
      { type: 'user/message', data: { message: { content: [{ type: 'text', text: '初判' }] } } },
      answer(2, 1, { inputTokens: 30, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }),
      answer(2, 2, { inputTokens: 7, outputTokens: 3, cacheReadTokens: 2, cacheWriteTokens: 0 })
    ])

    expect(readDshSessionUsage('room-1', { dshHome: home, now: Date.now() })).toEqual({
      input: 199, output: 28, cached: 52, calls: 3
    })
  })

  it('只认这个 sessionId 的房间；别的群/任务不串账，读不到/没 usage 返回 undefined', () => {
    const home = homeOf()
    writeSession(home, 'room-a', [answer(1, 1, { inputTokens: 10, outputTokens: 2 })])
    writeSession(home, 'room-b', [answer(1, 1, { inputTokens: 99, outputTokens: 9 })])

    expect(readDshSessionUsage('room-a', { dshHome: home, now: Date.now() })).toEqual({ input: 10, output: 2, calls: 1 })
    expect(readDshSessionUsage('room-b', { dshHome: home, now: Date.now() })).toEqual({ input: 99, output: 9, calls: 1 })
    expect(readDshSessionUsage('room-missing', { dshHome: home, now: Date.now() })).toBeUndefined()

    const noUsage = homeOf()
    writeSession(noUsage, 'room-none', [{ type: 'assistant/message', data: { turn: 1, step: 1 } }])
    expect(readDshSessionUsage('room-none', { dshHome: noUsage, now: Date.now() })).toBeUndefined()
  })
})

describe('按会话读「还没拿到结果的 tool/call」', () => {
  const toolCall = (callId: string, name: string, args: string) => ({
    type: 'tool/call', data: { turn: 1, step: 1, callId, name, arguments: args }
  })
  const toolResult = (callId: string) => ({
    type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', toolCallId: callId, source: { kind: 'tool', callId } } }
  })

  it('只返回还没出结果的调用；同名不同参的另一次调用也分开', () => {
    const home = homeOf()
    writeSession(home, 'session-monkey', [
      toolCall('c1', 'mcp__macrobay__get_news', '{"q":1}'),
      toolCall('c2', 'mcp__macrobay__get_news', '{"q":2}'),
      toolResult('c1'),
      toolCall('c3', 'mcp__macrobay__generate_post', '{"submittedBy":"祖师爷"}')
    ])

    expect(readDshSessionPendingToolCalls('session-monkey', { dshHome: home, now: Date.now() })).toEqual([
      { callId: 'c2', name: 'mcp__macrobay__get_news', arguments: '{"q":2}' },
      { callId: 'c3', name: 'mcp__macrobay__generate_post', arguments: '{"submittedBy":"祖师爷"}' }
    ])
  })

  it('会话读不到返回 undefined（不拿空数组冒充「没有待完成调用」）', () => {
    expect(readDshSessionPendingToolCalls('session-missing', { dshHome: homeOf(), now: Date.now() })).toBeUndefined()
  })
})

describe('按房间汇总整单用量（2026-12-25：房间日志没有 usage，用量在各参与 bot 的群会话）', () => {
  const writeState = (home: string, room: Record<string, unknown>): void => {
    mkdirSync(join(home, 'bot'), { recursive: true })
    writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({ rooms: { [String(room.id)]: room } }))
  }
  const bareAnswer = (turnNumber: number) => ({
    type: 'assistant/message', data: { turn: turnNumber, step: 1, message: { role: 'assistant', content: [] }, stream: 'end' }
  })

  it('只按 room.sessions / segments / parts 的会话汇总；房间自身无 usage、别的房间与 bot 私聊不串进来', () => {
    const home = homeOf()
    const roomId = 'session-room-1'
    writeState(home, {
      id: roomId,
      name: '巳蛇写帖',
      members: ['bot-a', 'bot-b'],
      sessions: { 'bot-a': 'session-a', 'bot-b': 'session-b' },
      segments: { 'bot-a': [{ sessionId: 'session-a-old' }] },
      parts: [{ sessionId: 'session-room-old' }],
      sessionId: roomId
    })
    // 真实房间日志形态：assistant/message 只有 turn/step/message/stream，没有 usage。
    writeSession(home, roomId, [turn(1), bareAnswer(1)])
    writeSession(home, 'session-room-old', [turn(1), bareAnswer(1)])
    writeSession(home, 'session-a', [
      turn(1), answer(1, 1, { inputTokens: 10, outputTokens: 1, cacheReadTokens: 5, cacheWriteTokens: 0 })
    ])
    writeSession(home, 'session-b', [
      turn(1), answer(1, 1, { inputTokens: 20, outputTokens: 2 })
    ])
    writeSession(home, 'session-a-old', [
      turn(1), answer(1, 1, { inputTokens: 3, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1 })
    ])
    // 干扰：别的房间的 bot 群会话、bot 自己的私聊会话——都不在这间房的映射里。
    writeSession(home, 'session-other-room', [
      turn(1), answer(1, 1, { inputTokens: 999, outputTokens: 99 })
    ])
    writeSession(home, 'session-bot-private', [
      turn(1), answer(1, 1, { inputTokens: 888, outputTokens: 88 })
    ])

    expect(readDshRoomUsage(roomId, { dshHome: home, now: Date.now() })).toEqual({
      input: 40, output: 4, cached: 6, calls: 3
    })
  })

  it('房间不在 state.json / 参与会话都没有 usage → undefined（不补 0）', () => {
    const home = homeOf()
    writeState(home, { id: 'session-room-2', members: ['bot-a'], sessions: { 'bot-a': 'session-a' } })
    writeSession(home, 'session-a', [turn(1), bareAnswer(1)])

    expect(readDshRoomUsage('session-room-2', { dshHome: home, now: Date.now() })).toBeUndefined()
    expect(readDshRoomUsage('session-room-missing', { dshHome: home, now: Date.now() })).toBeUndefined()
    expect(readDshRoomUsage('session-room-2', { dshHome: homeOf(), now: Date.now() })).toBeUndefined()
  })

  it('映射里的某个会话文件读不到 → 不拿部分和冒充整单，返回 undefined', () => {
    const home = homeOf()
    const roomId = 'session-room-partial'
    writeState(home, {
      id: roomId,
      members: ['bot-a', 'bot-b'],
      sessions: { 'bot-a': 'session-a', 'bot-b': 'session-missing' },
      sessionId: roomId
    })
    writeSession(home, roomId, [turn(1), bareAnswer(1)])
    writeSession(home, 'session-a', [
      turn(1), answer(1, 1, { inputTokens: 10, outputTokens: 1, cacheReadTokens: 5, cacheWriteTokens: 0 })
    ])
    // bot-b 的群会话文件缺失（拿不到，不是「没有用量」）。
    expect(readDshRoomUsage(roomId, { dshHome: home, now: Date.now() })).toBeUndefined()
  })

  it('明细版：按角色（botId）分账 + 每次调用的事件时间，供按棒切分', () => {
    const home = homeOf()
    const roomId = 'session-room-detail'
    writeState(home, {
      id: roomId,
      sessions: { 'bot-a': 'session-detail-a', 'bot-b': 'session-detail-b' },
      sessionId: roomId
    })
    writeSession(home, roomId, [turn(1), bareAnswer(1)])
    writeSession(home, 'session-detail-a', [
      { ...turn(1), time: 1_000 },
      { ...answer(1, 1, { inputTokens: 10, outputTokens: 1, cacheReadTokens: 5 }), time: 1_500 },
      { ...answer(1, 2, { inputTokens: 20, outputTokens: 2 }), time: 2_500 }
    ])
    writeSession(home, 'session-detail-b', [
      { ...turn(1), time: 3_000 },
      { ...answer(1, 1, { inputTokens: 7, outputTokens: 1 }), time: 3_500 }
    ])

    const detail = readDshRoomUsageDetail(roomId, { dshHome: home, now: Date.now() })
    expect(detail.state).toBe('available')
    if (detail.state !== 'available') throw new Error('expected available')
    expect(detail.usage).toEqual({ input: 42, output: 4, cached: 5, calls: 3 })
    expect(detail.byMember).toEqual({
      'bot-a': { input: 35, output: 3, cached: 5, calls: 2 },
      'bot-b': { input: 7, output: 1, calls: 1 }
    })
    expect(detail.events).toEqual([
      { at: 1_500, input: 15, output: 1, cached: 5, botId: 'bot-a' },
      { at: 2_500, input: 20, output: 2, botId: 'bot-a' },
      { at: 3_500, input: 7, output: 1, botId: 'bot-b' }
    ])
  })

  it('明细版不可用时给固定原因码（房间不在/没有成员会话/没有 usage），不补 0', () => {
    const home = homeOf()
    expect(readDshRoomUsageDetail('', { dshHome: home, now: Date.now() })).toEqual({ state: 'unavailable', reasonCode: 'room-id-missing' })
    expect(readDshRoomUsageDetail('session-missing', { dshHome: home, now: Date.now() })).toEqual({ state: 'unavailable', reasonCode: 'room-not-found' })
    expect(readDshRoomUsageDetail('session-empty', { dshHome: homeOf(), now: Date.now() })).toEqual({ state: 'unavailable', reasonCode: 'room-not-found' })
    writeState(home, { id: 'session-no-sessions' })
    expect(readDshRoomUsageDetail('session-no-sessions', { dshHome: home, now: Date.now() }))
      .toEqual({ state: 'unavailable', reasonCode: 'no-member-sessions' })
    writeState(home, { id: 'session-no-usage', sessions: { 'bot-a': 'session-no-usage-a' } })
    writeSession(home, 'session-no-usage-a', [turn(1), bareAnswer(1)])
    expect(readDshRoomUsageDetail('session-no-usage', { dshHome: home, now: Date.now() }))
      .toEqual({ state: 'unavailable', reasonCode: 'no-usage' })
  })
})
