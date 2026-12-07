import { describe, expect, it, vi } from 'vitest'

import {
  FIELD_TOKEN_BUDGET,
  estimatedTokens,
  parseDirectionAnswer,
  parseStrengthAnswer,
  parseTitleAnswer,
  scoreWithFieldQuestions,
  type FieldCall,
  type FieldQuestionMessage
} from './newsSentimentFieldScoring'

const BODY = 'A'.repeat(1500) + 'ZZZ-MARKER' + 'A'.repeat(4489) + 'B'.repeat(6000)
const TITLE = 'Fed holds rates steady as inflation cools'

function mockCall(answers: Record<string, string[]>) {
  const messages: Record<string, FieldQuestionMessage[][]> = { direction: [], strength: [], title: [] }
  const call = vi.fn(async (field: string, sent: readonly FieldQuestionMessage[], attempt: number) => {
    messages[field]!.push([...sent])
    const text = answers[field]?.[attempt] ?? ''
    return { ok: true as const, text, durationMs: 10 + attempt }
  }) as unknown as FieldCall
  return { call, messages }
}

const base = { title: TITLE, body: BODY, sourceName: 'binance-square-news' }

describe('三问字段流', () => {
  it('三问各回一个合规答案：拼出极性/强度/实体/事件类/译文，3 次调用', async () => {
    const { call } = mockCall({
      direction: ['bearish | BTC,ETF | exploit'],
      strength: ['4'],
      title: ['美联储维持利率不变']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result).toMatchObject({
      polarity: 'bearish', strength: 4, titleZh: '美联储维持利率不变', eventKind: 'exploit', calls: 3
    })
    expect(result.entities).toEqual([
      { name: 'BTC', kind: 'asset' },
      { name: 'ETF', kind: 'org' }
    ])
    expect(result.durations).toHaveLength(3)
    expect(result.estimatedInputTokens.direction).toBeGreaterThan(0)
    expect(result.estimatedInputTokens.strength).toBeGreaterThan(0)
    expect(result.estimatedInputTokens.title).toBeGreaterThan(0)
    expect(result.maxTokens).toEqual({ direction: 64, strength: 32, title: 100 })
  })

  it('方向带一句解释但只要闭集词唯一就接受；实体空、事件类闭集外归 other', async () => {
    const { call } = mockCall({
      direction: ['我认为是 bearish | | not-a-kind'],
      strength: ['4'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.polarity).toBe('bearish')
    expect(result.entities).toEqual([])
    expect(result.eventKind).toBe('other')
  })

  it('强度回 strong → 重试一次；第二次回 4 → 成功且共 4 次调用', async () => {
    const { call } = mockCall({
      direction: ['neutral | | other'],
      strength: ['strong', '4'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.strength).toBe(4)
    expect(result.calls).toBe(4)
  })

  it('强度两次都无效 → 整条失败并写明字段；不调用标题问', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['strong', 'strong'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result).toMatchObject({ ok: false, code: 'field-invalid:strength', calls: 3 })
    expect(messages.title).toHaveLength(0)
  })

  it('译文超 90 字/超原题 2 倍 → 丢弃译文，极性与强度照常返回', async () => {
    const { call } = mockCall({
      direction: ['bullish | BTC | etf-approval'],
      strength: ['5'],
      title: ['中'.repeat(91)]
    })
    const result = await scoreWithFieldQuestions({ ...base, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.polarity).toBe('bullish')
    expect(result.strength).toBe(5)
    expect(result.titleZh).toBeUndefined()
  })

  it('三次问法各自带正文的分寸：第 1 问带正文、第 2 问只带 1500 字、第 3 问只带标题', async () => {
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      title: ['译文']
    })
    await scoreWithFieldQuestions({ ...base, call })
    const userOf = (field: string, index = 0) => messages[field]![index]!.find((message) => message.role === 'user')!.content
    expect(userOf('direction')).toContain('article:')
    expect(userOf('direction')).toContain(BODY.slice(0, 100))
    // 第 2 问只带前 1500 字：BODY 第 1500 个字符之后的内容不该出现。
    expect(userOf('strength')).toContain(BODY.slice(0, 100))
    expect(userOf('strength')).not.toContain('ZZZ-MARKER')
    expect(userOf('title')).toBe(TITLE)
  })

  it('输入超预算自动截断：单问 ≤ 8k、三问合计 ≤ 20k，仍是 3 问', async () => {
    const huge = { ...base, title: 'T'.repeat(30_000), body: 'A'.repeat(60_000) }
    const { call, messages } = mockCall({
      direction: ['neutral | | other'],
      strength: ['3'],
      title: ['译文']
    })
    const result = await scoreWithFieldQuestions({ ...huge, call })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    for (const field of ['direction', 'strength', 'title'] as const) {
      const sent = messages[field]![0]!
      const tokens = sent.reduce((sum, message) => sum + estimatedTokens(message.content), 0)
      expect(tokens).toBeLessThanOrEqual(FIELD_TOKEN_BUDGET.perCall)
    }
    const total = result.estimatedInputTokens.direction + result.estimatedInputTokens.strength + result.estimatedInputTokens.title
    expect(total).toBeLessThanOrEqual(FIELD_TOKEN_BUDGET.perItem)
    expect(result.calls).toBe(3)
  })

  it('解析边界：强度 strong 无效、数字 4 有效；方向闭集外单词无效', () => {
    expect(parseStrengthAnswer('strong')).toBeUndefined()
    expect(parseStrengthAnswer('4')).toBe(4)
    expect(parseStrengthAnswer('强度 5 档')).toBe(5)
    expect(parseStrengthAnswer('10')).toBeUndefined()
    expect(parseDirectionAnswer('sideways | BTC | other')).toBeUndefined()
    expect(parseDirectionAnswer('neutral | BTC | other')?.polarity).toBe('neutral')
    expect(parseTitleAnswer('“译文”')).toBe('译文')
    expect(parseTitleAnswer('   ')).toBeUndefined()
  })
})
