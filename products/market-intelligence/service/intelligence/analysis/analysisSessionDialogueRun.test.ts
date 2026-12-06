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

  /**
   * 用户 2026-12-06 19:2x：单问超时后**自动重试一次**（同一问），仍超时才判失败。
   * 2026-12-06 真机：Q1 其实 1.1 秒就答完了，端口却报超时——所以一次超时不能直接把整条判死。
   */
  it('retries a timed-out question once before giving up', async () => {
    const answer: Record<string, string> = {
      previous: '过去 8 小时 BTC 涨 2.24%。', judgement: '杠杆在加仓。', expectation: '偏震荡。',
      plan: '别追。\n建议：等确认\n避免：追第一根', chip: '方向：震荡'
    }
    const calls: string[] = []
    const invoke = vi.fn(async ({ questionId, callIndex }: { questionId: string; callIndex: number }) => {
      calls.push(`${questionId}#${callIndex}`)
      // 第一问第一次超时，第二次答上；其余照答。
      if (questionId === 'previous' && callIndex === 1) return { ok: false as const, errorCode: 'timeout' }
      return { ok: true as const, text: answer[questionId] ?? '' }
    })
    const result = await runSessionOpenDialogue({
      language: 'zh-CN', slices: [], snapshotNumbers: [2.24], now: () => 0, invoke
    })
    expect(result.kind).toBe('ok')
    // 重试用的是**同一问**、新的 call_index（io 表的唯一键是 run+call_index，不能复用）。
    expect(calls.slice(0, 2)).toEqual(['previous#1', 'previous#2'])
    expect(calls).toHaveLength(6)
  })

  it('fails the run when the same question times out twice', async () => {
    const invoke = vi.fn(async ({ questionId }: { questionId: string }) =>
      questionId === 'previous'
        ? { ok: false as const, errorCode: 'timeout' }
        : { ok: true as const, text: 'x' })
    const result = await runSessionOpenDialogue({
      language: 'zh-CN', slices: [], snapshotNumbers: [], now: () => 0, invoke
    })
    expect(result).toMatchObject({ kind: 'failed', questionId: 'previous', reason: 'timeout' })
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  /**
   * 2026-12-06 19:45 真机：Q4 写了「跌 2% 再进」，数字核不到出处，整条被判失败。
   * 用户口径：**盘口建议只给动作，不给点位**——Q4 出现数字就只缺「建议/避免」这一段，
   * 其余照发（Q4 是 gap 段，不是骨架）。
   */
  it('gaps only the action section when the plan carries a number, and still publishes the rest', async () => {
    const result = await runSessionOpenDialogue(deps({
      previous: '过去 8 小时 BTC 涨 0.31%。',
      judgement: '杠杆在加仓。',
      expectation: '后面 8 小时偏震荡。',
      plan: '别追第一根。\n建议：跌 2% 再分批\n避免：在放量里追',
      chip: '方向：震荡'
    }).deps)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.sessionPlan).toEqual({ suggested: '依据不足，先不动', avoid: '依据不足，先不动' })
    // 其余四段照发：过去、预期、原因都在。
    expect(result.narrative.previous).toContain('0.31%')
    expect(result.narrative.expectation).toContain('偏震荡')
    expect(result.narrative.judgement).toContain('杠杆')
    expect(result.narrative.direction).toBe('震荡')
  })

  it('accepts a plan that only names actions', async () => {
    const result = await runSessionOpenDialogue(deps({
      previous: '过去 8 小时 BTC 涨 0.31%。',
      judgement: '杠杆在加仓。', expectation: '偏震荡。',
      plan: '别追第一根。\n建议：等回踩确认再分批\n避免：在第一根放量里追',
      chip: '方向：震荡'
    }).deps)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.sessionPlan).toEqual({ suggested: '等回踩确认再分批', avoid: '在第一根放量里追' })
  })

  /**
   * Q3/Q5 是缺口段：数字核不到出处时**不整条失败**（19:45 那次是 Q4，但那一步的判据对
   * 所有 gap 段都太严：一处写错就把整条判死）。
   */
  it('gaps a non-fatal section instead of failing the whole run when its number is untraced', async () => {
    const result = await runSessionOpenDialogue(deps({
      previous: '过去 8 小时 BTC 涨 0.31%。',
      judgement: '杠杆在加仓。',
      expectation: '成交比 24 小时均值高 9.9%。',
      plan: '建议：等确认\n避免：追高', chip: '方向：震荡'
    }).deps)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.narrative.expectation).toContain('这次没拿到')
  })

  it('publishes a run whose chip never came back, leaving the direction open', async () => {
    const result = await runSessionOpenDialogue(deps({
      previous: '过去 8 小时 BTC 涨 0.31%。', judgement: '杠杆在加仓。', expectation: '偏震荡。',
      plan: '建议：等确认\n避免：追高'
    }).deps)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 芯片没回来：方向不猜（编排器落「未定」），整条照样发。
    expect(result.narrative.direction).toBeUndefined()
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
