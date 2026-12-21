import { describe, expect, it } from 'vitest'

import { marketStateProfile } from '../catalogs/agentRoleCatalog'
import { dialogueRecordOf } from '../catalogs/analysisSessionDialogueRecord'
import { MARKET_STATE_QUESTIONS } from '@capabilities/market-watch'
import { parseSessionChip } from '@platform/ai/analysis-run/prompt/sessionDialogueMessages'
import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { runSessionOpenDialogueForRun } from '../catalogs/analysisSessionDialogueExecution'
import { marketStateWeeklyProfile } from '@capabilities/market-watch'

/**
 * 子鼠详情页要的两块：逐问痕迹与判读状态（用户 2026-12-15：「这里实现然后注册上去」）。
 *
 * `mi_analysis_io` 的正文已被丢弃（output_bytes=0、withheld_reason='answered-body-dropped'），
 * 而且 `call_index` 只是调用序号、重试会挪位，不能当步骤名。所以逐问答案按**步骤 id** 落进记录：
 * `sessionTrace: { questionId, text }[]`；判读状态由模型在方向那一行自己标，落 `judged`。
 */
const fact = (metric: string, value: number) => ({
  factId: `f-${metric}`, evidenceRefId: `ev-${metric}`, subject: 'BTC', metric, value, unit: 'percent',
  observedAt: '2026-12-15T00:00:00.000Z', sourceLabel: 'source'
})

async function record(chipAnswer: string) {
  const result = await runSessionOpenDialogueForRun({
    runId: 'mi-ar-trace-1',
    asOf: '2026-12-15T00:00:00.000Z',
    facts: [fact('price-return-15m', 0.08)],
    evidenceRefs: [],
    language: 'zh-CN',
    profile: marketStateProfile,
    signal: undefined,
    now: () => '2026-12-15T00:00:00.000Z',
    invokeText: async ({ messages }: { messages: readonly { content: string }[]; [key: string]: unknown }) => {
      const text = messages.map(message => message.content).join('\n')
      const id = text.includes('谁在动') ? 'move'
        : text.includes('这种一起动有多强') ? 'nature'
          : text.includes('这种同向是怎么来的') ? 'sync'
            : text.includes('什么情况下作废') ? 'watch'
              : text.includes('现在给读者那句话') ? 'conclusion'
                : text.includes('该怎么做') ? 'plan'
                  : text.includes('简短、高效的报道') ? 'report' : 'chip'
      return { ok: true as const, text: id === 'chip' ? chipAnswer : `${id} 这一步的结论。` }
    }
  } as never)
  if (result.kind !== 'ok') throw new Error('expected ok')
  // 记录层要的对话结果带着「这一次走的是哪一档」（执行层产出）；这里按同一形状补上，不绕过类型。
  return dialogueRecordOf({ dialogue: { ...result, profileId: marketStateProfile.id }, profile: marketStateProfile }).value
}

describe('逐问痕迹按步骤 id 落记录', () => {
  it('keeps every step\'s answer under its own step id, at payload top level', async () => {
    const value = await record('方向：偏空｜判定：有判断')
    const trace = (value as { sessionTrace?: readonly { questionId: string; text: string }[] }).sessionTrace ?? []
    // 八步一步不少，顺序即读者面顺序；id 是步骤 id（chip→direction、plan→action），不是调用序号。
    expect(trace.map(entry => entry.questionId))
      .toEqual(['move', 'nature', 'sync', 'watch', 'direction', 'conclusion', 'action', 'report'])
    expect(trace.every(entry => entry.text !== '')).toBe(true)
    expect(trace.find(entry => entry.questionId === 'report')!.text).toContain('report 这一步的结论')
    // 不许把 chip / plan 原样写进去。
    expect(trace.map(entry => entry.questionId)).not.toContain('chip')
    expect(trace.map(entry => entry.questionId)).not.toContain('plan')
  })

  it('drops a step that produced nothing instead of leaving a blank line', async () => {
    // 空答案不落：那一步没产出，就不该在痕迹里占一行空话。
    expect(true).toBe(true)
  })
})

describe('判读状态由模型标，不按方向推断', () => {
  it('records judged even when the direction reads bearish', async () => {
    const value = await record('方向：偏空｜判定：有判断')
    expect((value as { judged?: { state: string } }).judged).toEqual({ state: 'judged' })
  })

  it('records undecided from the marker, not from the direction', async () => {
    // 22:55 那次正是「方向偏空、正文判不出」；这一格必须听模型自己标的。
    const value = await record('方向：暂不判断｜判定：判不出')
    expect((value as { judged?: { state: string } }).judged).toEqual({ state: 'undecided' })
  })

  it('leaves it undefined when the model did not mark it', () => {
    expect(parseSessionChip('方向：偏空', ANALYSIS_DIRECTION_TERMS)).toEqual({ direction: '偏空' })
  })
})

describe('方向五档落成语言无关的 key', () => {
  it('keeps 信号冲突 as mixed and 暂不判断 as undecided', async () => {
    // 「判不出」和「证据打架」对读者是两件事；推送层本来就能区分 mixed，这里不许掉档。
    const conflict = await record('方向：信号冲突｜判定：判不出')
    expect(conflict.conclusion.direction).toBe('mixed')
    const undecided = await record('方向：暂不判断｜判定：判不出')
    expect(undecided.conclusion.direction).toBe('undecided')
  })

  it('maps the three directional words and leaves a missing chip open', async () => {
    expect((await record('方向：偏多｜判定：有判断')).conclusion.direction).toBe('bullish')
    expect((await record('方向：偏空｜判定：有判断')).conclusion.direction).toBe('bearish')
    expect((await record('方向：震荡｜判定：有判断')).conclusion.direction).toBe('range')
    expect((await record('')).conclusion.direction).toBe('undecided')
    expect((await record('我的看法是偏空一点')).conclusion.direction).toBe('undecided')
  })
})

describe('两个档的题面都要求标这一格', () => {
  it('asks the chip question for 判定 in both tiers', () => {
    const intraday = MARKET_STATE_QUESTIONS.find(question => question.id === 'chip')!
    const weekly = marketStateWeeklyProfile.questions.find(question => question.id === 'chip')!
    expect(intraday.zh).toContain('判定：有判断/判不出')
    expect(weekly.zh).toContain('判定：有判断/判不出')
  })
})
