import { describe, expect, it } from 'vitest'

import {
  REVIEWER_BOT, WRITER_BOT_BY_STYLE, buildPickGoal, buildReviewGoal, buildWriteGoal, reviewPassed, runBatonChain
} from './postBatonChain'
import { FIRST_BATON_BOT, GROUP_HOST_BOT } from './publishGroupRequest'

type Reply = { ok: true; text: string; status: 'ok' } | { ok: false; code: string }

/** 合格稿：`<稿>` 里至少两行、不短于 60 字（parseFetchedDraft 的判据）。 */
const DRAFT = (body: string): string => `<稿>\n${body}\n这是一篇够长的正文，为了满足至少六十个字的判据，这里继续补足字数，写到超过六十个字符为止。\n</稿>`

function chain(replies: (goal: string, botName: string) => Reply) {
  const calls: Array<{ botName: string; goal: string }> = []
  return {
    calls,
    input: {
      requestKey: 'post-x-20261212', groupName: '发稿·测试 09:30', style: 'molin' as const,
      material: '正文：\n一段够长的原文，用来证明每个棒都拿到材料。', materialTitle: '申猴 · 重点舆情',
      askOther: async (q: { botName: string; goal: string }): Promise<Reply> => { calls.push(q); return replies(q.goal, q.botName) },
      withDeadline: async (work: Promise<Reply>) => await work,
      overBudget: () => false,
      logStep: () => undefined,
      now: () => 1_000
    }
  }
}

describe('逐棒真派（2026-12-12：群是显示器，不是发动机）', () => {
  it('① 按顺序走完：白鳞候选 → 巳蛇选 → 写手写 → 巳蛇审，每棒都有返回', async () => {
    const { input, calls } = chain((goal) => {
      if (goal.includes('原样发到群')) return { ok: true, text: '好的', status: 'ok' }
      if (goal.includes('请你先出候选')) return { ok: true, text: '候选一：观点甲', status: 'ok' }
      if (goal.includes('白鳞交来三个候选')) return { ok: true, text: '选第一个，身份＝持币人', status: 'ok' }
      if (goal.includes('请写整篇正文')) return { ok: true, text: DRAFT('正文整篇'), status: 'ok' }
      return { ok: true, text: '过', status: 'ok' }
    })
    const result = await runBatonChain(input as never)
    expect(result.ok).toBe(true)
    const batons = calls.filter((entry) => !entry.goal.includes('原样发到群'))
    expect(batons.map((entry) => entry.botName)).toEqual([
      FIRST_BATON_BOT, REVIEWER_BOT, WRITER_BOT_BY_STYLE.molin, REVIEWER_BOT
    ])
    // 每棒产物原样贴群（交管理员代发），产物全文在贴文里。
    const pastes = calls.filter((entry) => entry.goal.includes('原样发到群'))
    expect(pastes).toHaveLength(4)
    expect(pastes[0]!.botName).toBe(GROUP_HOST_BOT)
    expect(pastes[0]!.goal).toContain('候选一：观点甲')
    expect(pastes[0]!.goal).toContain('三个候选')
    expect(pastes[2]!.goal).toContain('正文整篇')
    expect(result.draft).toContain('正文整篇')
    expect(result.drafts).toBe(1)
    expect(result.calls).toBe(8)
  })

  it('② 白鳞不回（没返回）→ 立刻收口，不往下跳', async () => {
    const { input, calls } = chain(() => ({ ok: false, code: 'timeout' }))
    const result = await runBatonChain(input as never)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('candidates-missing')
    expect(calls).toHaveLength(1)
  })

  it('③ 审不过 → 回写手改一次 → 再过；只改一轮，不无限重试', async () => {
    let drafts = 0
    const reviews: string[] = []
    const { input, calls } = chain((goal) => {
      if (goal.includes('原样发到群')) return { ok: true, text: '好的', status: 'ok' }
      if (goal.includes('请你先出候选')) return { ok: true, text: '候选一', status: 'ok' }
      if (goal.includes('白鳞交来三个候选')) return { ok: true, text: '选第一个', status: 'ok' }
      if (goal.includes('主编打了回来') || goal.includes('请写整篇正文')) {
        drafts += 1
        return { ok: true, text: DRAFT(`第 ${drafts} 版`), status: 'ok' }
      }
      const verdict = drafts === 1 ? '不过：第二段要落到钱怎么办' : '过'
      reviews.push(verdict)
      return { ok: true, text: verdict, status: 'ok' }
    })
    const result = await runBatonChain(input as never)
    expect(result.ok).toBe(true)
    expect(result.drafts).toBe(2)
    expect(reviews).toEqual(['不过：第二段要落到钱怎么办', '过'])
    expect(calls.filter((entry) => !entry.goal.includes('原样发到群'))).toHaveLength(6)
  })

  it('改两轮仍不过 → 收口（第三代仍不过就停，不无限重试）', async () => {
    let drafts = 0
    const { input, calls } = chain((goal) => {
      if (goal.includes('原样发到群')) return { ok: true, text: '好的', status: 'ok' }
      if (goal.includes('请你先出候选')) return { ok: true, text: '候选一', status: 'ok' }
      if (goal.includes('白鳞交来三个候选')) return { ok: true, text: '选第一个', status: 'ok' }
      if (goal.includes('请写整篇正文') || goal.includes('主编打了回来')) {
        drafts += 1
        return { ok: true, text: DRAFT(`第 ${drafts} 版`), status: 'ok' }
      }
      return { ok: true, text: '不过：还不够', status: 'ok' }
    })
    const result = await runBatonChain(input as never)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('review-failed')
    expect(result.drafts).toBe(3)
    expect(calls.filter((entry) => entry.goal.includes('主编打了回来'))).toHaveLength(2)
  })

  it('审了两次还不过 → 不算成功（交给工作流收口）', async () => {
    const { input } = chain((goal) => {
      if (goal.includes('请你先出候选')) return { ok: true, text: '候选一', status: 'ok' }
      if (goal.includes('白鳞交来三个候选')) return { ok: true, text: '选第一个', status: 'ok' }
      if (goal.includes('请写整篇正文') || goal.includes('主编打了回来')) return { ok: true, text: DRAFT('正文'), status: 'ok' }
      return { ok: true, text: '不过：还不够', status: 'ok' }
    })
    const result = await runBatonChain(input as never)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('review-failed')
  })

  it('问句形状：每棒都带单号／材料；选观点只要三样、不要正文', () => {
    expect(buildPickGoal('候选一')).toContain('不要写正文')
    expect(buildWriteGoal({ choice: '选第一个', style: 'molin', material: '正文：…' })).toContain('版面：深度')
    expect(buildReviewGoal('正文')).toContain('不过：要改哪几处')
    expect(reviewPassed('过')).toBe(true)
    expect(reviewPassed('不过：要改')).toBe(false)
    expect(reviewPassed('拿不准')).toBe(false)
  })
})
