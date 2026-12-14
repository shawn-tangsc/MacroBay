import { describe, expect, it } from 'vitest'

import {
  assembleNewsInterpretation, newsReadingOptions, newsRoundQuestions, parseAudienceAnswer,
  parseInvalidationAnswer, parseReadingAnswers, stripReadingLetters
} from './newsInterpretationRounds'
import { newsAudiencePolicy, resolveNewsAudienceText } from '../../../contracts/newsAudience'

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
  it('asks four short questions and never asks for a JSON object', () => {
    const questions = newsRoundQuestions({ title: '币安把 24.8 万枚比特币转入新钱包', options })
    for (const text of [questions.facts, questions.readings, questions.invalidation, questions.audience]) expect(text.length).toBeGreaterThan(0)
    const all = `${questions.facts}\n${questions.readings}\n${questions.invalidation}`
    // 一次性 JSON 是这次要拆掉的东西：题面里不许再出现字段结构。
    expect(all).not.toContain('"what"')
    expect(all).not.toContain('JSON')
    expect(all).not.toContain('字段结构')
    // 读数清单不在这几段里重复（只在第一条消息出现一次）：这里不出现编号清单。
    expect(questions.readings).toContain('上面列的读数')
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
    // 「我的判断」2026-12-13 起改叫「什么情况下这个看法会变」：申猴不判多空，
    // 标题跟着内容走（`newsInterpretationTemplateText.sectionTitles`）。
    const order = ['刚刚收到消息', '发生了什么', '什么情况下这个看法会变']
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

describe('第 4 问：受众（开放回答，用户 2026-12-09 改口径）', () => {
  it('asks an open question and prints no numbered candidate list', () => {
    const { audience } = newsRoundQuestions({ title: '某条新闻', options })
    // 2026-12-09 新口径：直接说「这群人叫什么」，不再是「12 字说清楚」那种软题面。
    expect(audience).toContain('这群人叫什么')
    expect(audience).not.toContain('用一句不超过 12 个字')
    expect(audience).not.toContain('做 ETH 合约的短线交易者')
    // 一旦列清单，模型就会挑，反而丢了它自己的判断。
    expect(audience).not.toContain('1 ')
    expect(audience).not.toContain('合约/杠杆')
  })

  it('requires two pointable sentences before a story may become a deep review', () => {
    // 判据形同虚设过（真库 7 是 / 0 否 / 13 缺席），所以题面必须点名两件事，而不是四条软条件。
    const { deepReview } = newsRoundQuestions({ title: 'x', options })
    expect(deepReview).toContain('点名一个具体矛盾')
    expect(deepReview).toContain('点名这群人会怎么办')
    expect(deepReview).toContain('同时说得出下面两句')
    expect(deepReview).toContain('「可能影响」')
    expect(deepReview).toContain('回「否」')
  })

  it('asks for a group name, not a "关注……的" sentence', () => {
    const { audience } = newsRoundQuestions({ title: 'x', options })
    expect(audience).toContain('关注')
    expect(audience).toContain('ETH 合约短线客')
  })

  it('keeps the answer as written and only trims the shape', () => {
    expect(parseAudienceAnswer('做 ETH 合约的短线交易者')).toBe('做 ETH 合约的短线交易者')
    expect(parseAudienceAnswer('「做 ETH 合约的短线交易者」')).toBe('做 ETH 合约的短线交易者')
  })

  it('truncates at the 12-character limit instead of failing', () => {
    const long = parseAudienceAnswer('做 ETH 合约还盯着资金费率和爆仓风险的短线交易者')!
    // 空格不计名额：中英混写时「做 ETH」中间的 2 个空格不该把字挤掉。
    expect([...long].filter(character => character !== ' ')).toHaveLength(newsAudiencePolicy.maximumCharacters)
  })

  it('drops an empty or punctuation-only answer, and shows nothing', () => {
    expect(parseAudienceAnswer('   ')).toBeUndefined()
    expect(parseAudienceAnswer('。')).toBeUndefined()
    expect(resolveNewsAudienceText(undefined, '   ')).toBeUndefined()
  })

  it('prefers the analysis answer over the scoring one, and falls back when absent', () => {
    expect(resolveNewsAudienceText('做 ETH 合约的短线交易者', '现货持有者')).toBe('做 ETH 合约的短线交易者')
    expect(resolveNewsAudienceText(undefined, '现货持有者')).toBe('现货持有者')
    expect(resolveNewsAudienceText('  ', '  ')).toBeUndefined()
  })
})

describe('只有标题时的题面（用户 2026-12-09）', () => {
  it('tells the model to read the article by itemId, and to say so when it cannot', () => {
    const { facts } = newsRoundQuestions({
      title: '某条只有标题的新闻', options, itemId: 'item-1', bodyMissing: true,
      newsUrl: 'https://example.com/a'
    })
    expect(facts).toContain('item-1')
    // 三级兜底：先抓自己的链接、再按标题搜一次、都不行才仅据标题。
    expect(facts).toContain('https://example.com/a')
    expect(facts).toContain('web_fetch')
    expect(facts).toContain('web_search')
    expect(facts).toContain('最多搜 1 次')
    expect(facts).toContain('仅据标题')
    expect(facts).toContain('查过但没拿到')
    // 正文在的时候不出现这套话，免得模型去抓不需要抓的东西。
    expect(newsRoundQuestions({ title: 'x', options }).facts).not.toContain('web_fetch')
  })
})

describe('真机那条坏推送：正文只一份、没有编号残留（2026-12-09）', () => {
  const options2 = newsReadingOptions([{ evidenceRefId: 'ev-a', label: 'BTC 现货 ETF 5 日净流入 9,645 万美元' }])

  it('prints the opening line and the link exactly once', () => {
    const text = assembleNewsInterpretation({
      title: '贝莱德 ETF 申报把量子计算风险列为威胁', directionText: '偏空',
      facts: '贝莱德申报文件把量子计算风险列为威胁。', marketText: '影响 BTC 现货 ETF 的资金叙事，一天内可见。',
      judgements: parseReadingAnswers('A：印证，ETF 净流入说明资金还在', options2).judgements,
      invalidation: '若 ETF 5 日净流入转负，判断不成立。', sourceUrl: 'https://example.com/p', language: 'zh-CN'
    })
    expect(text.match(/刚刚收到消息/gu)).toHaveLength(1)
    expect(text.match(/原文链接/gu)).toHaveLength(1)
    expect(text).not.toMatch(/到\s*[A-L]|(?:^|\s)[A-L](?=[.、])/u)
  })

  it('strips the list letters the model leaked into the sentence', () => {
    expect(stripReadingLetters('到 L 全是 BTC 和 ETF 的净流入')).toBe('全是 BTC 和 ETF 的净流入')
    expect(stripReadingLetters('A. ETF 净流入')).toBe('ETF 净流入')
  })
})

describe('判断段不重复方向词', () => {
  it('does not print 偏空 twice when the invalidation starts with the same word', () => {
    const text = assembleNewsInterpretation({
      directionText: '偏空',
      facts: '日银总裁称物价与 2% 目标一致。',
      judgements: [],
      invalidation: '偏空；如果日本央行下一次会议明确不再收紧，这个判断就不成立。',
      language: 'zh-CN'
    })
    expect(text).toContain('偏空。如果日本央行')
    expect(text).not.toContain('偏空。偏空')
  })
})
