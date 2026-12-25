import { afterEach, describe, expect, it, vi } from 'vitest'

import { startFreshPartBeforeTask, startFreshPartViaPoster, startFreshPartViaPosterResult } from './dshFreshPartBeforeTask'
import {
  beginAnalysisRun,
  claimFreshPartForRun,
  endAnalysisRun,
  resetNewsRunContextForTest
} from './dshNewsRunContext'

afterEach(() => {
  resetNewsRunContextForTest()
})

describe('startFreshPartBeforeTask：按任务边界换干净 part', () => {
  it('同一 runId 只换一次（多问链/重试共用这一段），下一 run 再换', async () => {
    const order: string[] = []
    const port = {
      startFreshPart: vi.fn(async () => {
        order.push('fresh')
        return { state: 'started' as const, sessionId: 'session-fresh' }
      })
    }
    const first = await startFreshPartBeforeTask({ port, botId: 'session-capital', runId: 'run-1' })
    const second = await startFreshPartBeforeTask({ port, botId: 'session-capital', runId: 'run-1' })
    expect(port.startFreshPart).toHaveBeenCalledTimes(1)
    // 同一任务链的后续各问仍显式发到第一问换出来的新段（不回落到服务端猜当前 part）。
    expect(first.sessionId).toBe('session-fresh')
    expect(second).toEqual({ claim: 'skip-claimed', state: 'started', sessionId: 'session-fresh' })

    endAnalysisRun('run-1')
    await startFreshPartBeforeTask({ port, botId: 'session-capital', runId: 'run-2' })
    expect(port.startFreshPart).toHaveBeenCalledTimes(2)
    expect(order).toEqual(['fresh', 'fresh'])
  })

  it('同一 bot 已有另一条 run 在跑时不抢占，只记 another-analysis-active', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const port = {
      startFreshPart: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh' }))
    }
    beginAnalysisRun('run-1')
    expect(claimFreshPartForRun('run-1', 'session-capital')).toBe('claim')
    const blocked = await startFreshPartBeforeTask({
      port, botId: 'session-capital', runId: 'run-2',
      log: (level, event, fields) => logs.push({ event: `${level}:${event}`, fields })
    })
    expect(blocked).toMatchObject({ state: 'failed', code: 'another-analysis-active' })
    expect(port.startFreshPart).not.toHaveBeenCalled()
    expect(logs).toEqual([{
      event: 'info:MI_DSH_FRESH_PART',
      fields: { runId: 'run-2', botId: 'session-capital', state: 'not-started', code: 'another-analysis-active' }
    }])
  })

  it('换段忙/抛错 → 显式 failed，不抛、不重试，调用方据此不落旧段', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const busy = { startFreshPart: vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-part-busy' as const })) }
    const busyResult = await startFreshPartBeforeTask({
      port: busy, botId: 'session-x', runId: 'run-busy',
      log: (_level, event, fields) => logs.push({ event, fields })
    })
    expect(busyResult).toMatchObject({ state: 'failed', code: 'dsh-part-busy' })
    expect(busyResult.sessionId).toBeUndefined()
    expect(busy.startFreshPart).toHaveBeenCalledTimes(1)
    expect(logs[0]).toEqual({
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'run-busy', botId: 'session-x', state: 'not-started', code: 'dsh-part-busy' }
    })

    const throwing = { startFreshPart: vi.fn(async () => { throw new Error('socket hang up') }) }
    const throwResult = await startFreshPartBeforeTask({
      port: throwing, botId: 'session-x', runId: 'run-throw',
      log: (level, event, fields) => logs.push({ event: `${level}:${event}`, fields })
    })
    expect(throwResult).toMatchObject({ state: 'failed', code: 'fresh-part-threw' })
    expect(throwing.startFreshPart).toHaveBeenCalledTimes(1)
    expect(logs[1]).toEqual({
      event: 'warn:MI_DSH_FRESH_PART',
      fields: { runId: 'run-throw', botId: 'session-x', state: 'not-started', code: 'fresh-part-threw', detail: 'socket hang up' }
    })
  })

  it('回滚开关 MACROBAY_FRESH_PART_BEFORE_TASK=0：全入口同一个开关，不换段', async () => {
    const previous = process.env.MACROBAY_FRESH_PART_BEFORE_TASK
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    try {
      const port = { startFreshPart: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh' })) }
      const result = await startFreshPartBeforeTask({ port, botId: 'session-x', runId: 'run-off' })
      expect(port.startFreshPart).not.toHaveBeenCalled()
      expect(result.sessionId).toBeUndefined()
    } finally {
      if (previous === undefined) delete process.env.MACROBAY_FRESH_PART_BEFORE_TASK
      else process.env.MACROBAY_FRESH_PART_BEFORE_TASK = previous
    }
  })

  it('固定角色不换段：小道童（chief）与祖师爷（channel-bot）按 roleId 跳过并留日志', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const port = { startFreshPart: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh' })) }
    const chief = await startFreshPartBeforeTask({
      port, botId: 'session-chief', runId: 'chief-task', roleId: 'chief',
      log: (_level, event, fields) => logs.push({ event, fields })
    })
    const channel = await startFreshPartBeforeTask({
      port, botId: 'session-founder', runId: 'channel-task', roleId: 'channel-bot',
      log: (_level, event, fields) => logs.push({ event, fields })
    })
    expect(port.startFreshPart).not.toHaveBeenCalled()
    expect(chief.claim).toBe('skip-role')
    expect(channel.claim).toBe('skip-role')
    expect(logs.map((line) => line.fields.code)).toEqual(['context-preserving-role', 'context-preserving-role'])
  })

  it('只有固定显示名时也识别：小道童一卦 / 祖师爷不换段；生肖角色照常换段', async () => {
    const port = { startFreshPart: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh' })) }
    await startFreshPartBeforeTask({ port, botId: 'session-chief', runId: 'by-name-chief', botName: '小道童一卦' })
    await startFreshPartBeforeTask({ port, botId: 'session-founder', runId: 'by-name-channel', botName: '祖师爷' })
    expect(port.startFreshPart).not.toHaveBeenCalled()

    const zodiac = await startFreshPartBeforeTask({
      port, botId: 'session-rat', runId: 'zodiac-task', roleId: 'zodiac-rat', botName: '子鼠 · 行情观察台'
    })
    expect(port.startFreshPart).toHaveBeenCalledTimes(1)
    expect(zodiac.sessionId).toBe('session-fresh')
  })
})

describe('startFreshPartViaPoster：只有 poster 的入口（兜底补投）走同一口径', () => {
  it('new-part 成功 → 返回新段 sessionId；失败只记具名日志、不抛', async () => {
    const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const post = vi.fn(async (endpoint: string, payload: Record<string, unknown>) => {
      calls.push({ endpoint, payload })
      return new Response(JSON.stringify({ ok: true, value: { sessionId: 'session-new' } }), { status: 200 })
    })
    const sessionId = await startFreshPartViaPoster({
      post, botId: 'session-chief', runId: 'fallback-1',
      log: (_level, event, fields) => logs.push({ event, fields })
    })
    expect(sessionId).toBe('session-new')
    expect(calls).toEqual([{
      endpoint: 'new-part',
      payload: { botId: 'session-chief', manual: true, clean: true }
    }])
    expect(logs).toEqual([{
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'fallback-1', botId: 'session-chief', state: 'started', sessionId: 'session-new' }
    }])

    const failLogs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const failed = await startFreshPartViaPoster({
      post: async () => null, botId: 'session-chief', runId: 'fallback-2',
      log: (_level, event, fields) => failLogs.push({ event, fields })
    })
    expect(failed).toBeUndefined()
    expect(failLogs[0]).toEqual({
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'fallback-2', botId: 'session-chief', state: 'not-started', code: 'new-part-unreachable' }
    })
  })

  it('new-part 的忙碌信封识别成 busy（供 wake 排队重试）；其它拒绝保留具名码', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const busy = await startFreshPartViaPosterResult({
      post: async () => new Response(JSON.stringify({
        ok: false, error: { code: 'bot/refused', message: 'Wait for the current turn to finish before starting a new part' }
      }), { status: 200 }),
      botId: 'session-snake', runId: 'wake-busy',
      log: (_level, event, fields) => logs.push({ event, fields })
    })
    expect(busy).toEqual({ state: 'not-started', code: 'new-part-busy', busy: true })
    expect(logs[0]).toEqual({
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'wake-busy', botId: 'session-snake', state: 'not-started', code: 'new-part-busy' }
    })

    const refused = await startFreshPartViaPosterResult({
      post: async () => new Response(JSON.stringify({ ok: false, error: { code: 'bot/not-found', message: 'Unknown Bot' } }), { status: 200 }),
      botId: 'session-snake', runId: 'wake-refused'
    })
    expect(refused).toEqual({ state: 'not-started', code: 'new-part-refused:bot/not-found' })
    expect(await startFreshPartViaPosterResult({
      post: async () => new Response(JSON.stringify({ ok: true, value: { sessionId: 'session-new' } }), { status: 200 }),
      botId: 'session-snake', runId: 'wake-ok'
    })).toEqual({ state: 'started', sessionId: 'session-new' })
  })
})
