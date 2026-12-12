import { describe, expect, it } from 'vitest'

import {
  CANDIDATE_BOT, MACRO_BOT, QUOTE_BOT, buildParallelDispatchGoal, dispatchParallel, parallelBatonNames, parseParallelNeeds
} from './postParallelBaton'

import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

type Reply = AskOtherResult

describe('并行派前置（2026-12-12 用户：群就该几个人同时在动）', () => {
  it('① 初判没说要读数／传导 → 只派白鳞，行为同旧', () => {
    const needs = parseParallelNeeds('能：盘口')
    expect(parallelBatonNames(needs)).toEqual([CANDIDATE_BOT])
  })

  it('② 初判说要读数 → 白鳞＋子鼠两条【开工】，一条请求里同时派', () => {
    const names = parallelBatonNames(parseParallelNeeds('能：深度，另外要子鼠读数'))
    expect(names).toEqual([CANDIDATE_BOT, QUOTE_BOT])
    const goal = buildParallelDispatchGoal({ groupName: '发稿·x', names })
    expect(goal).toContain('同时')
    expect(goal).toContain('开始 出候选')
    expect(goal).toContain('开始 拿读数')
    expect(goal.split('【开工】')).toHaveLength(3)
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
