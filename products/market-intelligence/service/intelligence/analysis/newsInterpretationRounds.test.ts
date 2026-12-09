import { describe, expect, it } from 'vitest'

import {
  assembleNewsInterpretation, newsReadingOptions, newsRoundQuestions, parseInvalidationAnswer, parseReadingAnswers
} from './newsInterpretationRounds'

/**
 * 申猴新闻解读改三轮问答（用户 2026-12-09）：不许再要一次性 JSON，每轮只说一件事，代码拼五段。
 *
 * 钉四件：题面里**没有 JSON 结构要求**；编号映射由代码做、对不上只丢那一条；围栏/多余话照用；
 * 拼出来的顺序是 身份行 → 发生了什么 → 读数 → 失效。
 */
const options = newsReadingOptions([
  { evidenceRefId: 'ev-a', label: 'A 项：BTC 24 小时 -1.2%，12-09 08:00' },
  { evidenceRefId: 'ev-b', label: 'B 项：ETF 净流出 2.9 亿美元，12-08 收盘' }
])

describe('三轮题面', () => {
  it('asks three short questions and never asks for a JSON object', () => {
    const questions = newsRoundQuestions({ title: '币安把 24.8 万枚比特币转入新钱包', options })
    for (const text of [questions.facts, questions.readings, questions.invalidation]) expect(text.length).toBeGreaterThan(0)
    const all = `${questions.facts}\n${questions.readings}\n${questions.invalidation}`
    // 一次性 JSON 是这次要拆掉的东西：题面里不许再出现字段结构。
    expect(all).not.toContain('"what"')
    expect(all).not.toContain('JSON')
    expect(all).not.toContain('字段结构')
    // 编号用 A/B，不用内部 evidence id。
    expect(all).toContain('A.')
    expect(all).toContain('B.')
    expect(all).not.toContain('ev-a')
  })
})

describe('第 2 问的答案怎么读', () => {
  it('maps letters back to evidence ids and keeps the reason', () => {
    const parsed = parseReadingAnswers('A：印证，价格没跟着涨说明抛压不实\nB 否证，ETF 在净流出', options)
    expect(parsed.judgements).toEqual([
      { letter: 'A', evidenceRefId: 'ev-a', effect: 'supports', reason: '印证，价格没跟着涨说明抛压不实' },
      { letter: 'B', evidenceRefId: 'ev-b', effect: 'contradicts', reason: '否证，ETF 在净流出' }
    ])
  })

  it('drops an unknown letter instead of failing the whole reading', () => {
    const parsed = parseReadingAnswers('A：印证，价格没动\nZ：这条不在清单里', options)
    expect(parsed.judgements.map(judgement => judgement.letter)).toEqual(['A'])
    expect(parsed.ignoredLetters).toEqual(['Z'])
  })

  it('accepts an answer wrapped in code fences — format is never a failure', () => {
    const parsed = parseReadingAnswers('```\nA：印证，价格没动\n```', options)
    expect(parsed.judgements).toHaveLength(1)
  })
})

describe('拼五段', () => {
  it('assembles 身份行 → 发生了什么 → 读数 → 失效 in order', () => {
    const text = assembleNewsInterpretation({
      whenText: '本周四',
      sourceLabel: '币安广场',
      facts: '币安因公钥已暴露，把约 24.86 万枚比特币转入新钱包。',
      judgements: parseReadingAnswers('A：印证，价格没跟涨\nB：否证，ETF 净流出', options).judgements,
      invalidation: '若 BTC 8 小时收益转正到 +1%，此判断不成立。',
      language: 'zh-CN'
    })
    const order = ['刚刚收到消息', '发生了什么', '我的判断']
    let cursor = -1
    for (const marker of order) {
      const index = text.indexOf(marker)
      expect(index, marker).toBeGreaterThan(cursor)
      cursor = index
    }
    expect(text).toContain('币安因公钥已暴露')
    expect(text).toContain('若 BTC 8 小时收益转正')
  })

  it('keeps an empty invalidation out of the text instead of writing a placeholder', () => {
    const text = assembleNewsInterpretation({
      facts: '某公司宣布裁员。',
      judgements: [],
      invalidation: parseInvalidationAnswer('   '),
      language: 'zh-CN'
    })
    expect(text).toContain('某公司宣布裁员')
    expect(text).not.toContain('未提供')
  })
})
