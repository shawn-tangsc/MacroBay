import { describe, expect, it } from 'vitest'

import {
  CANDIDATE_BOT, MACRO_BOT, QUOTE_BOT, buildParallelDispatchGoal, createStallNudge, dispatchParallel, parallelBatonNames, parseParallelNeeds
} from './postParallelBaton'

import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

type Reply = AskOtherResult

describe('并行派前置（2026-12-12 用户：群就该几个人同时在动）', () => {
  it('① 初判没说要读数／传导 → 只派白鳞，行为同旧', () => {
    const needs = parseParallelNeeds('能：盘口')
    expect(parallelBatonNames(needs)).toEqual([CANDIDATE_BOT])
  })

  it('② 初判说要读数 → 白鳞＋子鼠一起派，一条请求里同时派（不再逐条发【开工】）', () => {
    const names = parallelBatonNames(parseParallelNeeds('能：深度，另外要子鼠读数'))
    expect(names).toEqual([CANDIDATE_BOT, QUOTE_BOT])
    const goal = buildParallelDispatchGoal({ groupName: '发稿·x', names })
    expect(goal).toContain('同时')
    expect(goal).toContain('派给「白鳞 · 选题」')
    expect(goal).toContain('派给「子鼠 · 行情观察台」')
    // 2026-12-13：不再逐条发【开工】；派活本身就是一条请求。
    expect(goal).not.toContain('【开工】')
    expect(goal).toContain('PARALLEL:ok')
  })

  it('两条都要时三条【开工】；判传导那句单独认', () => {
    const names = parallelBatonNames(parseParallelNeeds('能：快讯；要辰龙判传导；需要读数'))
    expect(names).toEqual([CANDIDATE_BOT, QUOTE_BOT, MACRO_BOT])
  })

  it('③ 并行那一问超时 → 不阻塞，记 partial（缺哪几份）', async () => {
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const result = await dispatchParallel({
        requestKey: 'post-x', groupName: '发稿·x', gateAnswer: '能：深度；要子鼠读数',
        askOther: async (): Promise<Reply> => ({ ok: false, code: 'timeout' }),
        withDeadline: async (work: Promise<Reply>) => await work,
        overBudget: () => false,
        logStep: () => undefined,
        now: () => 1
      })
      expect(result.ok).toBe(false)
      expect(result.calls).toBe(1)
      expect(warns.join('\n')).toContain('partial')
    } finally {
      console.warn = original
    }
  })
})

describe('轮询空答兜底（2026-12-12 #S1ER：审不过后六轮 none，群里静止）', () => {
  it('连续 3 轮 none 才催一次；第 4 轮不重复催；出现 draft 清零', async () => {
    const asks: string[] = []
    const nudge = createStallNudge({
      requestKey: 'post-x', groupName: '发稿·x',
      askOther: async (goal) => { asks.push(goal.goal); return { ok: true, text: 'NUDGE:ok 青鳞', status: 'ok' } },
      logStep: () => undefined
    })
    await nudge('none'); await nudge('none')
    expect(asks).toHaveLength(0)
    await nudge('none')
    expect(asks).toHaveLength(1)
    expect(asks[0]).toContain('delegate_work')
    expect(asks[0]).toContain('没人接棒')
    await nudge('none')
    expect(asks).toHaveLength(1) // 只催一次
    const fresh = createStallNudge({ requestKey: 'post-y', groupName: 'g', askOther: async () => { asks.push('again'); return { ok: true, text: '', status: 'ok' } }, logStep: () => undefined })
    await fresh('none'); await fresh('none'); await fresh('draft'); await fresh('none'); await fresh('none')
    expect(asks.filter((goal) => goal === 'again')).toHaveLength(0)
  })
})
