import { describe, expect, it } from 'vitest'

import {
  CANDIDATE_BOT, MACRO_BOT, QUOTE_BOT, buildParallelDispatchGoal, capturePostOutline, createStallNudge, dispatchParallel, parallelBatonNames, parseParallelNeeds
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
    expect(asks[0]).toContain('只 @ 不算派')
    await nudge('none')
    expect(asks).toHaveLength(1) // 只催一次
    const fresh = createStallNudge({ requestKey: 'post-y', groupName: 'g', askOther: async () => { asks.push('again'); return { ok: true, text: '', status: 'ok' } }, logStep: () => undefined })
    await fresh('none'); await fresh('none'); await fresh('draft'); await fresh('none'); await fresh('none')
    expect(asks.filter((goal) => goal === 'again')).toHaveLength(0)
  })
})

describe('留痕自证（2026-12-12：这一格要么有值、要么说清为什么空）', () => {
  const spyBoard = () => {
    const written: Array<Record<string, unknown>> = []
    return { written, board: { setVersionTraces: (_postId: string, _v: number, traces: Record<string, unknown>) => { written.push(traces) } } }
  }

  it('没问出来 → traces-empty（带原因），不写库', async () => {
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const { written, board } = spyBoard()
      await capturePostOutline({ requestKey: 'post-x', askOutline: async () => undefined, board, log: () => undefined })
      // 键要在：null 键照写；但日志必须说清为什么空。
      expect(written).toHaveLength(1)
      expect(written[0]!.chainSteps).toBeNull()
      expect(warns.join('\n')).toContain('traces-empty')
    } finally { console.warn = original }
  })

  it('问出来 → traces-written（带键数与六步条数），并写库', async () => {
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const { written, board } = spyBoard()
      const text = ['大纲：', '1 立卡：a', '2 事实：b', '3 断：c', '4 观点：d', '5 预判：e', '6 钩子：f',
        '三拍：落=1 断=3 收=6', '五段：标题[0,2] 事实[3,9] 观点[10,20] 预判[21,30] 钩子[31,40]',
        '开工卡：', '素材：标题｜来源｜正文', '问题：q', '钱怎么办：不动'].join('\n')
      await capturePostOutline({ requestKey: 'post-y', askOutline: async () => text, board, log: () => undefined })
      expect(written).toHaveLength(1)
      expect(written[0]!.chainSteps).toHaveLength(6)
      expect(warns.join('\n')).toContain('traces-written')
    } finally { console.warn = original }
  })

  it('2026-12-13 口径反转：先问，问回来的那份说了算；群回执只补缺', async () => {
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const { written, board } = spyBoard()
      const log: Array<Record<string, unknown>> = []
      const askedText = ['大纲：', '1 立卡：来自问', '2 事实：b', '3 断：c', '4 观点：d', '5 预判：e', '6 钩子：f',
        '三拍：落=1 断=3 收=6', '开工卡：', '素材：问回来的｜来源｜正文', '问题：q', '钱怎么办：不动'].join('\n')
      // 群里也有一份，但只补问回来缺的那几项（这里给「版面」）。
      const chat = [{ round: 1, at: 1, lines: ['巳蛇 · 新闻编辑部 · 开工卡：版面：深度'] }]
      let asked = 0
      await capturePostOutline({
        requestKey: 'post-z1',
        askOutline: async () => { asked += 1; return askedText }, board, chat,
        log: (event: string, fields: Record<string, unknown>) => { log.push({ event, ...fields }) }
      })
      expect(asked).toBe(1)
      expect(written).toHaveLength(1)
      // 问回来的排前面：同一项两处都有时取问的那份。
      expect(written[0]!.chainSteps).toHaveLength(6)
      expect(JSON.stringify(written[0]!.material)).toContain('问回来的')
      expect(log.some((entry) => entry.step === 'traces-source' && entry.outcome === 'both')).toBe(true)
      expect(warns.join('\n')).toContain('traces-written')
    } finally { console.warn = original }
  })

  it('问不到才用群回执（群那份能抄出六步就算抄到）', async () => {
    const original = console.warn
    const warns: string[] = []
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const { written, board } = spyBoard()
      const log: Array<Record<string, unknown>> = []
      const outline = '大纲：1 立卡：a｜2 事实：b｜3 断：c｜4 观点：d｜5 预判：e｜6 钩子：f'
      await capturePostOutline({
        requestKey: 'post-z2', askOutline: async () => undefined, board,
        chat: [{ round: 1, at: 1, lines: [`巳蛇 · 新闻编辑部 · ${outline}`] }],
        log: (event: string, fields: Record<string, unknown>) => { log.push({ event, ...fields }) }
      })
      expect(written[0]!.chainSteps).toHaveLength(6)
      expect(log.some((entry) => entry.step === 'traces-source' && entry.outcome === 'chat')).toBe(true)
    } finally { console.warn = original }
  })
})
