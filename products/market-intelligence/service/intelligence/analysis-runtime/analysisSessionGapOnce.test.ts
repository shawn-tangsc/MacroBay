import { describe, expect, it, vi } from 'vitest'

import { MARKET_STATE_QUESTIONS } from '@capabilities/market-watch'
import { marketStateProfile } from '@capabilities/market-watch'
import { marketStateWeeklyProfile } from '@capabilities/market-watch'
import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { sessionOpenQuestionSet } from '@capabilities/market-open'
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
 * 「重点在前、缺口只说一次」（用户 2026-12-14：「你说了一堆废话，我都不知道重点在哪里，
 * 如果数据不足，开场挑明，哪些数据不足就行了」）。
 *
 * 旧写法让**每一问**都「点名写出是哪几档缺口」，于是六问里同一串缺口念了四五遍；
 * 结论与缺口又压到最后。现在：开头那一问先给结论 + 一次性说完缺口，后面各问不再复述。
 *
 * 这两条只查**题面**（我们自己的配置与拼装），不查模型输出——12-09 的口径不变。
 */
const fact = (metric: string, value: number) => ({
  factId: `f-${metric}`, evidenceRefId: `ev-${metric}`, subject: 'BTC', metric, value, unit: 'percent',
  observedAt: '2026-12-14T14:55:00.000Z', sourceLabel: 'source'
})

const moveQuestion = MARKET_STATE_QUESTIONS.find(question => question.id === 'move')!

describe('题面：开场先给结论，缺口只说一次', () => {
  it('asks the opening answer for the conclusion first, then the missing readings once', () => {
    expect(moveQuestion.zh).toContain('一次性点名这次缺的是哪几条读数')
    expect(moveQuestion.zh).toContain('只在开头说这一次，后面各段不许再提')
    // 旧口径「第一句不许出现窗口词」会让缺口清单根本写不出来，已换掉。
    expect(moveQuestion.zh).not.toContain('第一句不许出现任何数字、百分比或窗口词')
  })

  it('tells the opening question to state the gap in its opening, and later questions not to repeat it', async () => {
    const captured = new Map<string, string>()
    await runSessionOpenDialogue({
      language: 'zh-CN',
      questions: { id: 'market-state', questions: MARKET_STATE_QUESTIONS },
      slices: [
        { id: 'move', lines: ['BTC 15 分钟收益 0.08%'], facts: [fact('price-return-15m', 0.08)], missing: ['2 小时价格收益'], family: undefined },
        { id: 'nature', lines: ['BTC 8 小时收益 -0.51%'], facts: [fact('price-return-8h', -0.51)], missing: ['3 天价格收益'], family: undefined }
      ] as never,
      snapshotNumbers: [0.08, -0.51],
      now: () => 0,
      invoke: vi.fn(async ({ questionId, messages }: { questionId: string; messages: readonly { content: string }[] }) => {
        captured.set(questionId, messages.map(message => message.content).join('\n'))
        return { ok: true as const, text: questionId === 'chip' ? '方向：暂不判断' : '一段话。' }
      })
    })
    // 第一问：缺口在开头一次说完。
    expect(captured.get('move')).toContain('开头就把它一次说完')
    // 后面的问：缺口仍作为输入给它，但明令不要在正文里复述。
    expect(captured.get('nature')).toContain('不要复述')
    expect(captured.get('nature')).not.toContain('开头就把它一次说完')
    // 老指令（每问都要求点名写出缺口）必须消失。
    for (const text of captured.values()) expect(text).not.toContain('正文要点名写出是哪几档')
  })
})
describe('四段的先后：结论 → 依据 → 作废条件 → 动作', () => {
  it('asks the conclusion last, and makes it the operational call', () => {
    // 用户 2026-12-14：问的时候从后往前问，组装时才把操作建议放开头。
    const order = MARKET_STATE_QUESTIONS.map(question => question.id)
    const conclusion = MARKET_STATE_QUESTIONS.find(question => question.id === 'conclusion')!
    expect(conclusion.zh).toContain('第一句就是现在的操作建议')
    expect(conclusion.zh).toContain('继续做 / 降频 / 停手')
    expect(conclusion.zh).toContain('不出现档位名')
    // 结论排在事实（move）之后：没有上下文就不许先下判断。
    expect(order.indexOf('conclusion')).toBeGreaterThan(order.indexOf('move'))
    expect(order.indexOf('conclusion')).toBeGreaterThan(order.indexOf('chip'))
    // 事实那一问不再负责给结论。
    expect(moveQuestion.zh).not.toContain('第一句就是现在的操作建议')
  })

  it('keeps plan to the specifics instead of restating the opening call', () => {
    const plan = MARKET_STATE_QUESTIONS.find(question => question.id === 'plan')!
    expect(plan.zh).toContain('这里只写具体做什么、要避开什么')
    expect(plan.zh).toContain('不要再把开头那句总动作重复一遍')
  })

  it('asks the third part as invalidation, not as a generic watch list', () => {
    const watch = MARKET_STATE_QUESTIONS.find(question => question.id === 'watch')!
    expect(watch.zh).toContain('什么情况下作废')
    expect(watch.zh).toContain('哪条腿、越过什么')
    expect(watch.zh).toContain('在哪个窗口站住')
  })

  it('never names a writing genre in the prompts', () => {
    // 用户 2026-12-14：这套四段不叫「观点评论」，题面里也不许出现任何文章类型的叫法。
    for (const question of MARKET_STATE_QUESTIONS) {
      for (const name of ['观点评论', '快讯']) {
        expect(`${question.zh}${question.en}`, `${question.id}:${name}`).not.toContain(name)
      }
    }
  })
})
describe('动作不默认多头', () => {
  const plan = MARKET_STATE_QUESTIONS.find(question => question.id === 'plan')!

  it('ties the action to the direction line, not to an assumed long book', () => {
    // 用户 2026-12-14：子鼠有方向行（偏多/偏空/震荡），动作说的是那一侧的仓位与节奏。
    const conclusion = MARKET_STATE_QUESTIONS.find(question => question.id === 'conclusion')!
    expect(conclusion.zh).toContain('直接说出方向本身')
    expect(conclusion.zh).toContain('不叫你反手')
    // 「子鼠不判断方向」这个说法是错的：方向由方向行给，只是不给点位与时机。
    expect(conclusion.zh).not.toContain('子鼠不判断方向')
    expect(plan.zh).toContain('建议写给顺着这一档方向的人')
    expect(plan.zh).toContain('避免行留给反着的人一句')
    expect(plan.zh).toContain('不反手')
    const weeklyAction = marketStateWeeklyProfile.questions.find(question => question.id === 'action')!
    expect(weeklyAction.zh).toContain('两边都要交代')
    expect(weeklyAction.zh).toContain('不是叫你去做多')
  })

  it('carries no long-only example wording', () => {
    const all = [...MARKET_STATE_QUESTIONS.map(question => question.zh), marketStateWeeklyProfile.questions.map(question => question.zh).join('')].join('')
    // 「拿着」「不新加」这类默认多头的示例已经换成中性说法。
    expect(all).not.toContain('原来的仓位照常拿着')
    expect(all).not.toContain('不新加')
  })
})

describe('问序与给读者的段序是两件事', () => {
  it('shows the reader only the report, never the seven stitched answers', () => {
    const sections = marketStateProfile.narrative.sections
    expect(sections.map(section => section.key)).toEqual(['previous', 'judgement', 'expectation', 'plan'])
    // 读者看到的正文＝收束那一问写出的报道；其余三段留空（quiet：空段跳过，不补缺口句）。
    expect(sections[0]!.from).toEqual(['report'])
    for (const rest of sections.slice(1)) expect(rest.from).toEqual([])
    expect(marketStateProfile.quiet).toBe(true)
    expect(marketStateProfile.summaryFrom).toBe('report')
  })

  it('asks the seven thinking steps first and the report last', () => {
    const order = MARKET_STATE_QUESTIONS.map(question => question.id)
    expect(order).toEqual(['move', 'nature', 'sync', 'watch', 'chip', 'conclusion', 'plan', 'report'])
    expect(order.at(-1)).toBe('report')
  })

  it('keeps the gap in the first asked question, not in the conclusion', async () => {
    const captured = new Map<string, string>()
    await runSessionOpenDialogue({
      language: 'zh-CN',
      questions: { id: 'market-state', questions: MARKET_STATE_QUESTIONS },
      slices: [
        { id: 'move', lines: ['BTC 15 分钟收益 0.08%'], facts: [fact('price-return-15m', 0.08)], missing: ['3 天价格收益'], family: undefined }
      ] as never,
      snapshotNumbers: [0.08],
      now: () => 0,
      invoke: vi.fn(async ({ questionId, messages }: { questionId: string; messages: readonly { content: string }[] }) => {
        captured.set(questionId, messages.map(message => message.content).join('\n'))
        return { ok: true as const, text: questionId === 'chip' ? '方向：暂不判断' : '一段话。' }
      })
    })
    expect(captured.get('conclusion') ?? '').not.toContain('开头就把它一次说完')
  })
})

describe('冻结点是参考，不够可以自己取', () => {
  it('tells the model it may fetch, with source and instant, and need not fetch', () => {
    expect(moveQuestion.zh).toContain('参考')
    expect(moveQuestion.zh).toContain('你自己用只读工具去取')
    expect(moveQuestion.zh).toContain('需要才调，不需要不要调')
    expect(moveQuestion.zh).toContain('来源与时刻')
    // 旧的「只用这次给到的读数」这条唯一输入口径必须消失。
    expect(moveQuestion.zh).not.toContain('只用这次给到的读数')
  })

  it('never describes something it fetched as missing in the report', () => {
    const report = MARKET_STATE_QUESTIONS.find(question => question.id === 'report')!
    expect(report.zh).toContain('写实际补到的值并带上来源与时刻')
    expect(report.zh).toContain('不要再把它说成缺')
  })
})

describe('齐全不写，缺才写', () => {
  it('forbids announcing complete readings in the intraday prompt', () => {
    expect(moveQuestion.zh).toContain('读数齐全的时候')
    expect(moveQuestion.zh).toContain('不许提「齐全」「五条腿都在」')
  })

  it('carries the same rule in the weekly tier (conclusion and reasoning)', () => {
    const weekly = (id: string) => marketStateWeeklyProfile.questions.find(question => question.id === id)!
    expect(weekly('reasoning').zh).toContain('读数齐全时一个字都不许提')
    expect(weekly('conclusion').zh).toContain('读数齐全时不要交代「齐全」')
  })
})

describe('正文直接说方向，两边都交代', () => {
  it('bans the interface wording and asks for both sides', () => {
    const conclusion = MARKET_STATE_QUESTIONS.find(question => question.id === 'conclusion')!
    const plan = MARKET_STATE_QUESTIONS.find(question => question.id === 'plan')!
    expect(conclusion.zh).toContain('直接说出方向本身')
    expect(conclusion.zh).toContain('两边都要交代')
    expect(conclusion.zh).toContain('不叫你反手')
    expect(plan.zh).toContain('直接说方向本身')
    // 界面上的叫法不许出现在题面里（反例句本身就是在示范，2026-12-08 的口径）。
    for (const text of [conclusion.zh, plan.zh]) expect(text).not.toContain('方向行')
  })

  it('carries the same rule in the weekly action question', () => {
    const weekly = marketStateWeeklyProfile.questions.find(question => question.id === 'action')!
    expect(weekly.zh).toContain('直接说出方向本身')
    expect(weekly.zh).toContain('两边都要交代')
  })
})
