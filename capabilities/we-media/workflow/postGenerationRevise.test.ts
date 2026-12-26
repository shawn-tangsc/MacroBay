import { describe, expect, it } from 'vitest'

import { postOfGroupText, reviseVerdictOf, runPostRevise } from './postGenerationRevise'

/**
 * 续单运行时（用户 2026-12-15 授权）：同一个群再盯一段，等到审稿说「发」才写第 N+1 版。
 *
 * 四条判据，先红后绿：
 * ① 等到「结论：发」→ 同一条记录多一版（N+1），payload 里带读者原话与版本号
 * ② 推一次「改版 · 第 N 版」（没接线就不推，不假装推过）
 * ③ 审稿判「不发」→ 不写版本，如实回原因
 * ④ 超时 → 不写版本，如实回「没等到改稿与审稿结论」
 */
const MIN = 60_000

const harness = (input: Readonly<{
  rows: (poll: number) => readonly { speaker: string; text: string; at: string }[]
  push?: boolean
  timeoutMs?: number
  writerName?: string
  reviewerName?: string
}>) => {
  const appended: Array<{ version: number; title: string; body: string; feedback: string; review: string }> = []
  const pushed: Array<{ version: number; title: string }> = []
  const woken: string[] = []
  const handed: Array<{ version: number; title: string; body: string }> = []
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  let polls = 0
  let nowMs = 0
  const sleeps: number[] = []
  const result = runPostRevise(
    {
      workKey: 'postgen:某群@2026-12-15T00:00:00.000Z',
      roomId: 'room-1',
      feedback: '第二段数字不对，按 101k 改',
      version: 2,
      previousTitle: '上一版标题',
      previousBody: '上一版正文',
      ...(input.writerName === undefined ? {} : { writerName: input.writerName }),
      ...(input.reviewerName === undefined ? {} : { reviewerName: input.reviewerName })
    },
    {
      readRoom: async () => { polls += 1; return input.rows(polls) },
      appendVersion: (entry) => { appended.push({ version: entry.version, title: entry.title, body: entry.body, feedback: entry.feedback, review: entry.review }) },
      ...(input.push === true ? { pushRevision: async ({ version, title }) => { pushed.push({ version, title }) } } : {}),
      handoffRevision: async ({ version, title, body }) => { handed.push({ version, title, body }) },
      wakeReviewer: async ({ text }) => { woken.push(text) },
      sleep: async (ms) => { sleeps.push(ms); nowMs += ms },
      now: () => nowMs,
      pollMs: 1_000,
      timeoutMs: input.timeoutMs ?? 10 * MIN,
      log: (event, fields) => { logs.push(fields === undefined ? { event } : { event, fields }) }
    }
  )
  return { result, appended, pushed, handed, woken, sleeps, logs, polls: () => polls }
}

describe('续单闭环（2026-12-15 真机：写手改完只贴在群里，读者什么都没收到）', () => {
  it('写手只贴正文、不带标记也没 @ 审稿 → 平台主动叫醒审稿（带 @审稿人），不靠写手想起来', async () => {
    const longDraft = '今早 9 点前不看一眼保证金，做空这三只永续的就知道什么叫来不及。'.repeat(4)
    const h = harness({
      rows: (poll) => poll === 1
        ? [{ speaker: '墨鳞 · 观点评论', text: longDraft, at: 't1' }]
        : [{ speaker: '巳蛇 · 新闻编辑部', text: '结论：过', at: 't2' }],
      writerName: '墨鳞 · 观点评论',
      reviewerName: '巳蛇 · 新闻编辑部',
      push: true
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(true)
    expect(h.woken).toHaveLength(1)
    expect(h.woken[0]).toContain('@巳蛇 · 新闻编辑部')
    expect(h.woken[0]).toContain('终审规则全文')
    expect(h.woken[0]).toContain('只审对错')
    expect(h.woken[0]).not.toContain('先 read')
    // 同一版只叫一次，不刷屏。
    expect(h.woken.filter((text) => text.includes('@巳蛇'))).toHaveLength(1)
  })

  it('审稿写「【审正文】结论：过。」→ 判 pass，写第 N+1 版；「不过」判 reject', async () => {
    expect(reviseVerdictOf('【审正文】\n结论：过。')).toBe('pass')
    expect(reviseVerdictOf('【审标题】结论：通过')).toBe('pass')
    expect(reviseVerdictOf('结论：不过')).toBe('reject')
    expect(reviseVerdictOf('不过')).toBe('unknown')
    expect(reviseVerdictOf('【审正文】结论：不过：改第二段')).toBe('reject')
    expect(reviseVerdictOf('结论：再看看')).toBe('unknown')
    // 2026-12-15 真机：巳蛇把结论与理由写成一行「【审正文】 结论：过 理由：…」→ 认不出，续单一直等到超时。
    expect(reviseVerdictOf('【审正文】 结论：过 理由：正文只加了 3 处表情：😤 加在开头「扣一笔没有上限的钱！」之后')).toBe('pass')
    expect(reviseVerdictOf('【审正文】 结论：不过 理由：第二段数字对不上')).toBe('reject')
    // 打头那个词才算：「过程太长」不能被「过」抢走。
    expect(reviseVerdictOf('结论：过程太长，重写')).toBe('unknown')
  })
})

describe('C：改版交给祖师爷（不直接推频道）', () => {
  it('审过 → 第 N+1 版写进记录后**交给祖师爷**（handoff 一次），不走旧的直接推送', async () => {
    const h = harness({
      rows: (poll) => poll === 1
        ? [{ speaker: '墨鳞 · 观点评论', text: '【标题】新标题\n【正文】新正文' } as never]
        : [{ speaker: '巳蛇 · 新闻编辑部', text: '【审正文】结论：过。', at: 't2' }],
      push: true
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(true)
    expect(h.appended[0]!.version).toBe(3)
    expect(h.handed).toEqual([{ version: 3, title: '新标题', body: '新正文' }])
    // 两路只能发一条：交给祖师爷时不再走旧的直接推送。
    expect(h.pushed).toHaveLength(0)
  })
})

describe('续单运行时 runPostRevise', () => {
  it('① 等到审稿「发」→ 同一条记录写第 3 版，且读者原话逐字进记录', async () => {
    const h = harness({
      rows: (poll) => poll === 1
        ? [{ speaker: '墨鳞 · 观点评论', text: '【正文】改后的正文…', at: 't1' }]
        : [{ speaker: '巳蛇 · 新闻编辑部', text: '结论：发\n理由：已按 101k 改', at: 't2' }],
      push: true
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(true)
    expect(h.appended).toHaveLength(1)
    expect(h.appended[0]!.version).toBe(3)
    expect(h.appended[0]!.body).toBe('改后的正文…')
    expect(h.appended[0]!.feedback).toBe('第二段数字不对，按 101k 改')
  })

  it('② 审过只交一次（给祖师爷），版本号与标题对得上', async () => {
    const h = harness({
      rows: (poll) => poll === 1
        ? [{ speaker: '墨鳞 · 观点评论', text: '【标题】新标题\n【正文】新正文', at: 't1' }]
        : [{ speaker: '巳蛇 · 新闻编辑部', text: '结论：发', at: 't2' }],
      push: true
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(true)
    expect(h.handed).toEqual([{ version: 3, title: '新标题', body: '新正文' }])
  })

  it('③ 审稿判「不发」→ 不写版本，如实回原因', async () => {
    const h = harness({
      rows: () => [{ speaker: '巳蛇 · 新闻编辑部', text: '结论：不发\n理由：素材撑不住', at: 't1' }],
      push: true,
      timeoutMs: 3 * MIN
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(false)
    expect(h.appended).toHaveLength(0)
    expect(outcome.ok === false ? outcome.detail : '').toContain('不发')
  })

  it('④ 超时没等到结论 → 不写版本、如实说没等到', async () => {
    const h = harness({ rows: () => [], timeoutMs: 2 * MIN })
    const outcome = await h.result
    expect(outcome.ok).toBe(false)
    expect(h.appended).toHaveLength(0)
    expect(outcome.ok === false ? outcome.detail : '').toContain('没等到')
  })

  it('没接推送就不推，也不假装推过', async () => {
    const h = harness({
      rows: (poll) => poll === 1
        ? [{ speaker: '墨鳞 · 观点评论', text: '【正文】新正文', at: 't1' }]
        : [{ speaker: '巳蛇 · 新闻编辑部', text: '结论：发', at: 't2' }]
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(true)
    expect(h.pushed).toHaveLength(0)
  })

  it('审稿结论口径：只认「发」，不过/打回算没结算；标题正文按标记取', () => {
    expect(reviseVerdictOf('结论：发')).toBe('pass')
    expect(reviseVerdictOf('结论：不过：改第 2 处')).toBe('reject')
    expect(reviseVerdictOf('结论：不发\n理由：素材不够')).toBe('reject')
    expect(reviseVerdictOf('我再看看')).toBe('unknown')
    expect(postOfGroupText('【标题】新标题\n【正文】正文第一段\n第二段')).toEqual({ title: '新标题', body: '正文第一段\n第二段' })
  })
})

describe('2026-12-15 06:01 真机：审稿两行写法（【审正文】/结论：过/理由：…）+ 读完没结果要能诊断', () => {
  it('两行写法「【审正文】\n结论：过\n理由：…」→ 判过、写第 N+1 版、交给祖师爷', async () => {
    const draft = '今早 8:30 前还不动，9 点一到，这三只美股 ETF 永续的空头就要被硬生生扣一笔没有上限的钱！😱'
    const h = harness({
      rows: (poll) => poll === 1
        ? [{ speaker: '墨鳞 · 观点评论', text: `【正文】${draft}`, at: 't1' }]
        : [{
            speaker: '巳蛇 · 新闻编辑部',
            text: '【审正文】\n结论：过\n理由：第 41 版原有的 3 处表情位置没有改动；新增的 2 处都在句号之后。',
            at: 't2'
          }],
      push: true
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(true)
    expect(h.appended).toHaveLength(1)
    expect(h.appended[0]!.version).toBe(3)
    expect(h.handed).toEqual([{ version: 3, title: '上一版标题', body: draft }])
    // 诊断：看得到那一条被判成 pass。
    expect(h.logs.some((entry) => entry.event === 'post-revise-review-row'
      && entry.fields?.verdict === 'pass')).toBe(true)
  })

  it('一直读到空（真机 06:01 那次没有任何日志就停住）→ 留可诊断的等待日志，不假装没事', async () => {
    const h = harness({ rows: () => [], timeoutMs: 3 * MIN })
    const outcome = await h.result
    expect(outcome.ok).toBe(false)
    expect(h.polls()).toBeGreaterThan(1)
    expect(h.logs.some((entry) => entry.event === 'post-revise-waiting' && entry.fields?.rows === 0)).toBe(true)
    expect(h.logs.some((entry) => entry.event === 'post-revise-timeout')).toBe(true)
  })
})

describe('端到端（2026-12-15 05:16 真机复现）：写手交回 → 巳蛇单行「结论：过 理由：…」→ 祖师爷发一条改版', () => {
  it('整条走通：第 N+1 版进同一记录 → 唤醒祖师爷一次（带全文与工具名）→ publish_revision 只投一条', async () => {
    const { createPublishRevisionTool, revisionTextOf } = await import('@platform/desktop/main/mcp/tools/publishRevisionTool')
    const { revisionWakeTextOf } = await import('./postGenerationRevisionWake')
    // 真机形状：墨鳞按【正文】交回整版改后稿；巳蛇把结论与理由写成**一行**。
    const draft = '今早 8:30 前还不动，9 点一到，这三只美股 ETF 永续的空头就要被硬生生扣一笔没有上限的钱！😤 保证金撑不撑得到那一刻，看的是 8:30 前有没有动手。'
    const h = harness({
      rows: (poll) => poll === 1
        ? [{ speaker: '墨鳞 · 观点评论', text: `【正文】${draft}`, at: 't1' }]
        : [{ speaker: '巳蛇 · 新闻编辑部', text: '【审正文】 结论：过 理由：正文只加了 3 处表情，其余逐字未改。', at: 't2' }],
      push: true
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(true)
    // ① 第 N+1 版写进**同一条记录**（版本号 + 读者原话逐字 + 审稿原文）。
    expect(h.appended).toEqual([{ version: 3, title: '上一版标题', body: draft, feedback: '第二段数字不对，按 101k 改', review: '【审正文】 结论：过 理由：正文只加了 3 处表情，其余逐字未改。' }])
    // ② 只交给祖师爷一次，不直接推频道。
    expect(h.handed).toEqual([{ version: 3, title: '上一版标题', body: draft }])
    expect(h.pushed).toHaveLength(0)
    // ③ 唤醒消息带单号、第几版、改后全文与要调的工具。
    const wake = revisionWakeTextOf({ workKey: 'postgen:某群@2026-12-15T00:00:00.000Z', version: 3, title: '上一版标题', body: draft })
    expect(wake).toContain('第 3 版')
    expect(wake).toContain(draft)
    expect(wake).toContain('publish_revision')
    // ④ 祖师爷调 publish_revision → 频道投递一次，首行「改版 · 第 3 版」，第二行标题，空行后正文。
    const sent: Array<{ conversationKey: string; text: string; sourceId: string }> = []
    const recorded: string[] = []
    const tool = createPublishRevisionTool({
      draftOf: () => ({ workKey: 'postgen:x', version: 3, title: '上一版标题', body: draft, conversationKey: 'conv-777', delivered: false }),
      send: (async (input: { conversationKey: string; text: string; sourceId: string }) => { sent.push(input); return { state: 'delivered' } }) as never,
      recordDelivery: (_workKey, state) => { recorded.push(state) }
    })
    const posted = await tool.call({ workKey: 'postgen:x' })
    expect((posted as { isError?: boolean }).isError).toBeUndefined()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toBe(revisionTextOf({ version: 3, title: '上一版标题', body: draft }))
    expect(sent[0]!.text.split('\n')[0]).toBe('改版 · 第 3 版')
    expect(sent[0]!.text.split('\n')[1]).toBe('上一版标题')
    expect(sent[0]!.text).toContain(`\n\n${draft}`)
    expect(sent[0]!.sourceId).toBe('revision:postgen:x:v3')
    expect(recorded).toEqual(['sent'])
  })

  it('审稿单行「结论：不过 理由：…」→ 不写版、不唤醒祖师爷', async () => {
    const h = harness({
      rows: () => [{ speaker: '巳蛇 · 新闻编辑部', text: '【审正文】 结论：不过 理由：第二段数字对不上原文', at: 't1' }],
      push: true,
      timeoutMs: 3 * MIN
    })
    const outcome = await h.result
    expect(outcome.ok).toBe(false)
    expect(h.appended).toHaveLength(0)
    expect(h.handed).toHaveLength(0)
    expect(h.pushed).toHaveLength(0)
  })
})
