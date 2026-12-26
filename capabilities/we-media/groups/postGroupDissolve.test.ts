import { describe, expect, it } from 'vitest'

import { buildDissolveRequestGoal, GROUP_HOST_BOT } from '@platform/ai/agent/capabilities/group'

import { dissolveGroupTargetOf, isPlaceholderPostGroupName, runPostGroupDissolve } from './postGroupDissolve'

describe('§9.34 发送成功后异步删生成群 runPostGroupDissolve', () => {
  it('先探群、再请小道童一卦按 DISSOLVE 协议解散；目标群名正确', async () => {
    const asked: Array<{ botName: string; goal: string }> = []
    const probes: string[] = []
    const logs: Array<{ event: string }> = []
    const result = await runPostGroupDissolve({
      workKey: 'postgen:巳蛇 · 生成帖子 · 某帖 01:00:00@2026-12-26T01:00:00.000Z',
      groupName: '巳蛇 · 生成帖子 · 某帖 01:00:00',
      probeRoom: async (name) => { probes.push(name); return true },
      askOther: async (goal) => { asked.push(goal); return { ok: true, status: 'ok', text: 'DISSOLVE:巳蛇 · 生成帖子 · 某帖 01:00:00' } },
      log: (_level, event) => { logs.push({ event }) }
    })
    expect(result).toEqual({ result: 'dissolved' })
    expect(probes).toEqual(['巳蛇 · 生成帖子 · 某帖 01:00:00'])
    expect(asked).toEqual([{ botName: GROUP_HOST_BOT, goal: buildDissolveRequestGoal('巳蛇 · 生成帖子 · 某帖 01:00:00') }])
    expect(logs.some((entry) => entry.event === 'post-group-dissolve')).toBe(true)
  })

  it('群已不存在 → not-found 不再请主 Bot；无群名/非 postgen → skipped', async () => {
    let asked = 0
    const result = await runPostGroupDissolve({
      workKey: 'postgen:x@2026-12-26T00:00:00.000Z', groupName: '旧群',
      probeRoom: async () => false,
      askOther: async () => { asked += 1; return { ok: true, status: 'ok', text: '' } }
    })
    expect(result).toEqual({ result: 'not-found' })
    expect(asked).toBe(0)
    expect(await runPostGroupDissolve({ workKey: 'postgen:x', groupName: '' })).toMatchObject({ result: 'skipped' })
    expect(await runPostGroupDissolve({ workKey: 'pub:other', groupName: '群' })).toMatchObject({ result: 'skipped' })
  })

  it('主 Bot 不可用/超时/未回 DISSOLVE/抛错只记日志失败，不抛出', async () => {
    const workKey = 'postgen:fail@2026-12-26T00:00:00.000Z'
    const failed = await runPostGroupDissolve({ workKey, groupName: '群' })
    expect(failed).toEqual({ result: 'failed', reason: 'ask-bot-unavailable' })
    expect(await runPostGroupDissolve({
      workKey, groupName: '群', askOther: async () => ({ ok: true, status: 'ok', text: '已解散' })
    })).toMatchObject({ result: 'failed', reason: 'no-dissolve-receipt' })
    expect(await runPostGroupDissolve({
      workKey, groupName: '群', askOther: async () => { throw new Error('boom') }
    })).toMatchObject({ result: 'failed', reason: 'boom' })
  })

  it('明显合成群名（小道童兜底 · …）不探群、不请主 Bot，直接 skipped', async () => {
    let probes = 0
    let asked = 0
    expect(isPlaceholderPostGroupName('小道童兜底 · 2026-12-26T05:35:38.211Z')).toBe(true)
    expect(isPlaceholderPostGroupName('巳蛇 · 生成帖子 · China Stocks 13:27:21')).toBe(false)
    const result = await runPostGroupDissolve({
      workKey: 'postgen:小道童兜底 · 2026-12-26T05:35:38.211Z@2026-12-26T05:35:38.214Z',
      groupName: '小道童兜底 · 2026-12-26T05:35:38.211Z',
      probeRoom: async () => { probes += 1; return false },
      askOther: async () => { asked += 1; return { ok: true, status: 'ok', text: 'DISSOLVE:x' } }
    })
    expect(result).toEqual({ result: 'skipped', reason: 'placeholder-group-name' })
    expect(probes).toBe(0)
    expect(asked).toBe(0)
  })

  it('删群目标优先用工作记录真实群名/roomId，不用合成名', () => {
    expect(dissolveGroupTargetOf({
      boardGroupName: '小道童兜底 · 2026-12-26T05:35:38.211Z',
      workLogGroupName: '巳蛇 · 生成帖子 · China Stocks Head for Wo… 13:27:21',
      workLogRoomId: 'session-real'
    })).toEqual({
      groupName: '巳蛇 · 生成帖子 · China Stocks Head for Wo… 13:27:21',
      roomId: 'session-real',
      placeholder: false
    })
    expect(dissolveGroupTargetOf({
      boardGroupName: '小道童兜底 · 2026-12-26T05:35:38.211Z',
      workLogGroupName: '小道童兜底 · 2026-12-26T05:35:38.211Z',
      workLogRoomId: 'session-real',
      roomNameOf: (roomId) => roomId === 'session-real' ? '巳蛇 · 生成帖子 · 真实群' : undefined
    })).toMatchObject({ groupName: '巳蛇 · 生成帖子 · 真实群', roomId: 'session-real', placeholder: false })
    expect(dissolveGroupTargetOf({
      boardGroupName: '小道童兜底 · 2026-12-26T05:35:38.211Z',
      workLogGroupName: '小道童兜底 · 2026-12-26T05:35:38.211Z'
    })).toEqual({ groupName: '', placeholder: true })
    expect(dissolveGroupTargetOf({})).toEqual({ groupName: '', placeholder: false })
  })
})
