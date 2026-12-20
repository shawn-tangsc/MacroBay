import { describe, expect, it, vi } from 'vitest'

import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { sessionOpenQuestionSet } from '@capabilities/market-open'
import { calendarEventQuestionSet } from '../analysis-runtime/analysisSessionDialoguePrototype'
import { runSessionDialogue } from '@platform/ai/analysis-run/run/sessionDialogueRun'

type DialogueInput = Omit<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>
  & Partial<Pick<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>>
const runSessionOpenDialogue = (deps: DialogueInput): ReturnType<typeof runSessionDialogue> =>
  runSessionDialogue({
    ...deps,
    questions: deps.questions ?? sessionOpenQuestionSet,
    directionTerms: deps.directionTerms ?? ANALYSIS_DIRECTION_TERMS
  })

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
   * 数值出处**按整份冻结快照**核（用户 2026-12-09 09:5x，辰龙两笔真机失败）。
   *
   * ```
   * 08:14:56 / 08:30:00  schedule.asia.open → dialogue-judgement:number-not-traced:2.03% / 2.28%
   * 快照里 price-return-8h BTC = 2.2830498339715954，正文写「BTC 8 小时涨 +2.28%」
   * ```
   *
   * 数是真的、有出处、精度也对——被判「查无出处」只是因为第二问的切片里没有价格窗口。
   * 切片的作用是**控制给模型看什么**，不是判它有罪；把真数判成编造比漏判一次更糟。
   * 反向仍在：写一个快照里根本没有的数，照样红。
   */
  it('accepts a number the frozen snapshot carries, even when this question’s slice did not show it', async () => {
    const input = deps({
      previous: '过去 8 小时 BTC 涨 2.79%。',
      judgement: 'BTC 8 小时涨 2.28%，持仓在减、空头回补在推。',
      expectation: '偏震荡。', plan: '建议：a\n避免：b', chip: '方向：震荡'
    })
    const result = await runSessionOpenDialogue({ ...input.deps, snapshotNumbers: [2.2830498339715954, 2.79] })
    expect(result.kind).toBe('ok')
  })

  it('keeps a number the snapshot does not carry, without gating or a visible note', async () => {
    const input = deps({
      previous: '过去 8 小时 BTC 涨 2.79%。',
      judgement: '这波由持仓回补带动，涨幅 9.99%。',
      expectation: '偏震荡。', plan: '建议：a\n避免：b', chip: '方向：震荡'
    })
    const kept = await runSessionOpenDialogue({ ...input.deps, snapshotNumbers: [2.2830498339715954, 2.79] })
    expect(kept.kind).toBe('ok')
    if (kept.kind !== 'ok') return
    expect(kept.narrative.judgement).toContain('9.99%')
    expect(kept.gaps).toEqual([])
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
    // 每问**只调用一次**（用户 2026-12-10 10:4x 撤掉了自检回问）+ 那次超时重试 = 6 次。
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
  it('keeps the section and only records the untraced number (no gating, no note)', async () => {
    const result = await runSessionOpenDialogue(deps({
      previous: '过去 8 小时 BTC 涨 0.31%。',
      judgement: '杠杆在加仓。',
      expectation: '成交比 24 小时均值高 9.9%。',
      plan: '建议：等确认\n避免：追高', chip: '方向：震荡'
    }).deps)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 用户 2026-12-10：数字对不上**不删段、不判失败、也不给读者加标注**——原文照发，只进内部记录。
    expect(result.narrative.expectation).toContain('9.9%')
    expect(result.gaps).toEqual([])
  })

  it('keeps 暂不判断 and 信号冲突 apart instead of collapsing both into “no direction”', async () => {
    // 题面问五档、解析只认三档时，这两个词都会落空 → 方向变成 undefined、还记一条
    // 「解析不出」；读者分不出「判不出」与「证据打架」。
    for (const [written, expected] of [['暂不判断', '暂不判断'], ['信号冲突', '信号冲突']] as const) {
      const unchecked: Array<Record<string, unknown>> = []
      const base = deps({
        previous: '过去 8 小时 BTC 涨 0.31%。', judgement: '杠杆在加仓。', expectation: '偏震荡。',
        plan: '建议：等确认\n避免：追高', chip: `方向：${written}`
      })
      const result = await runSessionOpenDialogue({ ...base.deps, onUnchecked: (input) => unchecked.push({ ...input }) })
      expect(result.kind).toBe('ok')
      if (result.kind !== 'ok') return
      expect(result.narrative.direction).toBe(expected)
      expect(unchecked).not.toContainEqual({ questionId: 'chip', kind: 'direction-chip' })
    }
  })

  it('records a direction line it cannot read, without blocking or dropping anything', async () => {
    // 用户 2026-12-09：芯片解析不出三档之一 → 只记录，方向按「未定」走，那一段照发。
    const unchecked: Array<Record<string, unknown>> = []
    const base = deps({
      previous: '过去 8 小时 BTC 涨 2.24%。', judgement: '杠杆在加仓。', expectation: '偏震荡。',
      plan: '建议：等确认\n避免：追高', chip: '我的看法是偏空一点，但不完全确定'
    })
    const result = await runSessionOpenDialogue({ ...base.deps, onUnchecked: (input) => unchecked.push({ ...input }) })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 不猜方向、也不把芯片那段丢掉。
    expect(result.narrative.direction).toBeUndefined()
    expect(result.answers.chip).toContain('偏空一点')
    expect(unchecked).toContainEqual({ questionId: 'chip', kind: 'direction-chip' })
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

  it('no longer fails the run over an untraced number: it publishes the passage unchanged', async () => {
    const result = await runSessionOpenDialogue(deps({
      previous: '上一轮 15 分钟从 -0.16% 转到 3.7%。',
      judgement: 'x', expectation: 'x', plan: '建议：a\n避免：b', chip: '方向：震荡'
    }).deps)
    // 用户 2026-12-10：**整条失败只由形状触发**。数字对不上 → 照常发布，正文原样，缺口栏不出现。
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.narrative.previous).toContain('3.7%')
    expect(result.gaps).toEqual([])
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
    // 每问**一次**调用（不许追加引导式提问）；顺序按问走。
    expect(order).toHaveLength(7)
    expect(order.filter((id, index) => order.indexOf(id) === index))
      .toEqual(['event', 'variables', 'transmission', 'pricing', 'scenarios', 'plan', 'chip'])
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
  it('rejects an answer written as a JSON string instead of unwrapping it', async () => {
    // 用户 2026-12-09：不替模型改字。写成 JSON 字面量就是形状不对——这一问落缺口，
    // 绝不把带引号和 \n 的那串原样印给读者。
    const result = await runSessionOpenDialogue({
      language: 'zh-CN',
      slices: [
        { id: 'previous', facts: [], lines: ['[e1] BTC 8 小时价格收益 1.9%，截至 20:00'] },
        { id: 'judgement', facts: [], lines: [] },
        { id: 'expectation', facts: [], lines: [] },
        { id: 'plan', facts: [], lines: [] },
        { id: 'chip', facts: [], lines: [] }
      ],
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
    // 拒收：这一段的回答被换成了缺口句，不是那串 JSON 字符串。
    expect(result.answers.plan).not.toContain('建议：')
    expect(result.answers.plan).not.toContain('\\n')
    // 动作两行没有从 JSON 里被抠出来（我们不再解析它）。
    expect(result.sessionPlan.suggested).not.toContain('分批轻仓试多')
    // 其余四段照发。
    expect(result.narrative.previous).toContain('1.90%')
    expect(result.narrative.judgement).toContain('杠杆')
  })
})
