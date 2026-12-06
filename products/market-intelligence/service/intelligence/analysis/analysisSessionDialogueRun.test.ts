import { describe, expect, it, vi } from 'vitest'

import { runSessionOpenDialogue } from './analysisSessionDialogueRun'

/**
 * 盘口五问的编排（用户 17:3x）：Q1→Q5 逐问；Q1/Q2 失败整条失败，Q3/Q4/Q5 失败只缺那段；
 * 散文里对不上快照的百分比必须点名拒收。
 */
const deps = (answers: Partial<Record<string, string | undefined>>) => {
  const onAnswered = vi.fn()
  return {
    onAnswered,
    deps: {
      language: 'zh-CN' as const,
      slices: [],
      snapshotNumbers: [-0.16, 0.31],
      now: () => 0,
      invoke: vi.fn(async ({ questionId }: { questionId: string }) => {
        const text = answers[questionId]
        return text === undefined
          ? { ok: false as const, errorCode: 'timeout' }
          : { ok: true as const, text }
      }),
      onAnswered
    }
  }
}

describe('盘口五问编排', () => {
  it('collects five answers into the narrative and the two action lines', async () => {
    const { deps: input, onAnswered } = deps({
      previous: '上一轮 15 分钟从 -0.16% 转到 +0.31%。',
      judgement: '短线买盘在推，但中期仍弱。',
      expectation: '接下来偏震荡，等确认。',
      plan: '别追第一根。\n建议：等回踩确认再分批\n避免：在第一根放量里追',
      chip: '方向：偏空｜置信度：中'
    })
    const result = await runSessionOpenDialogue(input)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.sessionPlan).toEqual({ suggested: '等回踩确认再分批', avoid: '在第一根放量里追' })
    expect(result.narrative.direction).toBe('偏空')
    expect(result.narrative.confidence).toBe('中')
    // 每问答完都回调（有一个录一个）。
    expect(onAnswered).toHaveBeenCalledTimes(5)
  })

  it('fails the whole run when Q1 or Q2 is missing, and only gaps the last three', async () => {
    const q1Missing = await runSessionOpenDialogue(deps({ judgement: '主导因素' }).deps)
    expect(q1Missing).toMatchObject({ kind: 'failed', questionId: 'previous' })

    const q4Missing = await runSessionOpenDialogue(deps({
      previous: '上一轮 15 分钟从 -0.16% 转到 +0.31%。',
      judgement: '短线买盘在推。',
      expectation: '偏震荡。',
      chip: '方向：震荡'
    }).deps)
    expect(q4Missing.kind).toBe('ok')
    if (q4Missing.kind !== 'ok') return
    // Q4 没答：建议/避免写缺口句，不算整条失败。
    expect(q4Missing.sessionPlan.suggested).toBe('依据不足，先不动')
  })

  /**
   * 用户 18:4x：「过去 8 小时」段引用了别的窗口的数却写成 8 小时 → 红。
   * 判据不读句子：这一问的数值清单里只有 8 小时读数，写出来的百分比核不到出处就拒收。
   */
  it('rejects a past-8-hours answer citing a number from another window', async () => {
    const base = deps({ previous: '过去 8 小时 BTC 涨 2.79%。', judgement: 'x', expectation: 'x', plan: '建议：a\n避免：b', chip: '方向：震荡' })
    const strict = { ...base.deps, sectionNumbers: { previous: [2.79] } as const }
    expect((await runSessionOpenDialogue(strict)).kind).toBe('ok')

    const borrowed = deps({ previous: '过去 8 小时 BTC 涨 4.94%。', judgement: 'x', expectation: 'x', plan: '建议：a\n避免：b', chip: '方向：震荡' })
    const rejected = await runSessionOpenDialogue({ ...borrowed.deps, sectionNumbers: { previous: [2.79] } })
    expect(rejected).toMatchObject({ kind: 'failed', questionId: 'previous', reason: 'number-not-traced' })
  })

  it('rejects an answer whose percentage the snapshot does not carry, naming it', async () => {
    const result = await runSessionOpenDialogue(deps({
      previous: '上一轮 15 分钟从 -0.16% 转到 3.7%。',
      judgement: 'x', expectation: 'x', plan: '建议：a\n避免：b', chip: '方向：震荡'
    }).deps)
    expect(result).toMatchObject({ kind: 'failed', questionId: 'previous', reason: 'number-not-traced' })
    expect((result as { detail?: string }).detail).toContain('3.7%')
  })
})
