import { describe, expect, it, vi } from 'vitest'

import { calendarEventQuestionSet } from './analysisSessionDialoguePrototype'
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
    // Q4 没答：建议/避免写**带原因**的兜底句（不再写「依据不足」），不算整条失败。
    expect(q4Missing.sessionPlan.suggested).toContain('没拿到可用回答')
    expect(q4Missing.sessionPlan.suggested).toContain('原因：没等到回答')
    expect(q4Missing.sessionPlan.suggested).not.toContain('依据不足')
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
    expect(result.sessionPlan.suggested).toContain('写了具体数字')
    expect(result.sessionPlan.avoid).toContain('写了具体数字')
    expect(result.sessionPlan.suggested).not.toContain('依据不足')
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

/**
 * 辰龙的发布解读七问（用户 2026-12-06 22:2x）：问题集换一套，失败语义仍是「前两问骨架」。
 */
describe('发布解读七问', () => {
  const answers: Record<string, string> = {
    event: '美国 11 月 CPI 年率 3.3%，高于预期 3.2%、前值 3.1%（机构共识）。',
    variables: '10 年实际利率 1.92%（get_macro_rates_snapshot，截至本次数据截止）；关键阈值 2.00%。',
    transmission: 'CPI 超预期 → 加息预期升温 → 美元走强 → BTC 承压；时滞 1–3 天，衰减。',
    pricing: '下次会议降息概率 42%，比 24 小时前低 6 个百分点；发布后 15 分钟 BTC -0.8%，反应未走完。',
    scenarios: '乐观：概率 30%；中性：50%；悲观：20%。',
    plan: '这场的含义是路径后移。\n建议：等确认再分批\n避免：追第一根',
    chip: '方向：偏空｜置信度：中'
  }
  const invoke = (order: string[]) => vi.fn(async ({ questionId }: { questionId: string }) => {
    order.push(questionId)
    return { ok: true as const, text: answers[questionId] ?? '' }
  })

  it('asks the seven questions in order and hands every answer back to the caller', async () => {
    const order: string[] = []
    const result = await runSessionOpenDialogue({
      questions: calendarEventQuestionSet,
      language: 'zh-CN', slices: [], snapshotNumbers: [3.3, 3.2, 3.1, 1.92, 2.0, 42, 6, 0.8], now: () => 0, invoke: invoke(order)
    })
    expect(order).toEqual(['event', 'variables', 'transmission', 'pricing', 'scenarios', 'plan', 'chip'])
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.answers.event).toContain('3.3%')
    expect(result.answers.variables).toContain('2.00%')
    expect(result.sessionPlan).toEqual({ suggested: '等确认再分批', avoid: '追第一根' })
    expect(result.narrative.direction).toBe('偏空')
  })

  it('fails the run only when 这场发布 or 关键变量 cannot answer', async () => {
    const partial = (missing: string) => vi.fn(async ({ questionId }: { questionId: string }) =>
      questionId === missing ? { ok: false as const, errorCode: 'timeout' as const } : { ok: true as const, text: answers[questionId] ?? '' })
    // 骨架两问：缺一个就整条失败。
    for (const missing of ['event', 'variables']) {
      const result = await runSessionOpenDialogue({ questions: calendarEventQuestionSet, language: 'zh-CN', slices: [], snapshotNumbers: [3.3, 3.2, 3.1, 1.92, 2.0, 42, 6, 0.8], now: () => 0, invoke: partial(missing) })
      expect(result, missing).toMatchObject({ kind: 'failed', questionId: missing })
    }
    // 其余五问：只缺自己那一段，整条照发。
    for (const missing of ['transmission', 'pricing', 'scenarios', 'plan', 'chip']) {
      const result = await runSessionOpenDialogue({ questions: calendarEventQuestionSet, language: 'zh-CN', slices: [], snapshotNumbers: [3.3, 3.2, 3.1, 1.92, 2.0, 42, 6, 0.8], now: () => 0, invoke: partial(missing) })
      expect(result.kind, missing).toBe('ok')
    }
  })
})

/**
 * 空切片（Chief 2026-12-06）：切出 0 条不许画成空段落，也不许让模型空手作答——
 * 写成具名缺口（哪一问、缺哪一族读数），这一问不调模型；后三问本来就不带数据，照问。
 */
describe('空切片写成具名缺口', () => {
  it('names the missing family and skips the model call for that question', async () => {
    const invoke = vi.fn(async (_input: { questionId: string }) => ({ ok: true as const, text: '这一问的答案。' }))
    const onGap = vi.fn()
    const result = await runSessionOpenDialogue({
      questions: calendarEventQuestionSet,
      language: 'zh-CN',
      slices: [
        { id: 'event', facts: [], family: { zh: '这场发布的读数', en: 'the release readings' }, missing: ['实际值', '预期值'] },
        { id: 'variables', facts: [{ metric: 'us-10y-yield' }], lines: ['[e1] 美债 10 年期收益率 4.12%'] },
        { id: 'transmission', facts: [], family: { zh: '跨资产价格收益', en: 'cross-asset returns' } },
        { id: 'pricing', facts: [], family: { zh: '政策路径读数', en: 'policy path readings' } },
        { id: 'scenarios', facts: [] },
        { id: 'plan', facts: [] },
        { id: 'chip', facts: [] }
      ],
      snapshotNumbers: [4.12],
      now: () => 0,
      invoke,
      onGap
    })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 缺档点名到窗口：写「实际值、预期值这次没读到」，而不是笼统的「这一组读数没有」。
    expect(result.answers.event).toContain('实际值')
    expect(result.answers.event).toContain('预期值')
    const asked = invoke.mock.calls.map(call => (call[0] as { questionId: string }).questionId)
    expect(asked).not.toContain('event')
    expect(asked).not.toContain('transmission')
    expect(asked).toContain('variables')
    expect(onGap).toHaveBeenCalledWith(expect.objectContaining({ questionId: 'event', reason: 'slice-empty' }))
  })
})

describe('动作段的数字判据：窗口词不算数字', () => {
  const planRun = async (planText: string) => {
    const { deps: input } = deps({
      previous: '上一轮 15 分钟从 -0.16% 转到 +0.31%。',
      judgement: '短线买盘在推，但中期仍弱。',
      expectation: '接下来偏震荡，等确认。',
      plan: planText,
      chip: '方向：偏空｜置信度：中'
    })
    return runSessionOpenDialogue(input)
  }

  it('accepts a window word such as “等 24 小时确认再进”', async () => {
    // 用户 2026-12-07：动作段不许出现数字，但「7 日」「24 小时」这类**窗口词**不算数字。
    // 旧判据只要出现阿拉伯数字就判缺口，把这一句判成了「依据不足」。
    const result = await planRun('局面还行。\n\n建议：等 24 小时确认再进\n避免：追第一根放量')
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.answers.plan).toContain('等 24 小时确认再进')
  })

  it('still rejects a real number in the action lines', async () => {
    const result = await planRun('局面还行。\n\n建议：跌破 92000 就走\n避免：追第一根放量')
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 点位是数字，不是窗口词：这一段要落成具名缺口，不能照样发布。
    expect(result.answers.plan).not.toContain('92000')
  })
})

/**
 * 2026-12-06 20:02 真机：第四问模型写了完整的两行动作，成品却是「依据不足，先不动」。
 *
 * 两个原因钉在这里：
 * 1. 模型把整段写成**一个 JSON 字符串**（首尾引号 + 转义换行），不还原就会让「建议」吞掉「避免」；
 * 2. `plan` 这一问本来不带读数，却拿到一个**空数值白名单**，于是它前文里合法的 +1.90% 被判成
 *    「查不到出处」，整段被当缺口丢掉。
 */
const REAL_Q4 = JSON.stringify('过去 8 小时 BTC 涨 +1.90%、ETH 涨 +0.95%，BTC 更强；接下来 8 小时主要看 16:05 UTC 那批数据公布前后仓位是否继续增加，以及持仓能否继续增加。\n\n建议：分批轻仓试多，等回踩确认后再进入，等到确认后再加，不一次进满。\n\n避免：不追第一根放量，不在数据窗口前满仓，也不因持仓在增加就一次性把仓位加满。')

describe('第四问的真实原文（2026-12-06 20:02 那盘）', () => {
  it('parses both action lines out of the JSON-string answer', async () => {
    const result = await runSessionOpenDialogue({
      language: 'zh-CN',
      slices: [
        // 盘口五问的切片形状：plan 那一问本来就没有读数（空数组）。
        { id: 'previous', facts: [], lines: ['[e1] BTC 8 小时价格收益 1.9%，截至 20:00'] },
        { id: 'judgement', facts: [], lines: [] },
        { id: 'expectation', facts: [], lines: [] },
        { id: 'plan', facts: [], lines: [] },
        { id: 'chip', facts: [], lines: [] }
      ],
      // 这次快照里的 8 小时读数（真值 1.8978…/0.9505…，模型写 1.90%/0.95% 属合规写法）。
      snapshotNumbers: [1.8978834663647026, 0.9505703422053147],
      now: () => 0,
      invoke: vi.fn(async ({ questionId }: { questionId: string }) => {
        if (questionId === 'previous') return { ok: true as const, text: '过去 8 小时 BTC 涨 1.90%、ETH 涨 0.95%。' }
        if (questionId === 'judgement') return { ok: true as const, text: '杠杆在加仓。' }
        if (questionId === 'expectation') return { ok: true as const, text: '偏震荡。' }
        if (questionId === 'plan') return { ok: true as const, text: REAL_Q4 }
        return { ok: true as const, text: '方向：震荡｜置信度：中' }
      })
    })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 两行各自完整、互不吞并，也没有残留的引号或转义。
    expect(result.sessionPlan.suggested).toBe('分批轻仓试多，等回踩确认后再进入，等到确认后再加，不一次进满。')
    expect(result.sessionPlan.avoid).toBe('不追第一根放量，不在数据窗口前满仓，也不因持仓在增加就一次性把仓位加满。')
    expect(result.sessionPlan.suggested).not.toContain('避免')
    expect(result.sessionPlan.suggested).not.toContain('"')
  })
})
