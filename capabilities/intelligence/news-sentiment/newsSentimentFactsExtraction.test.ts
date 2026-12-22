import { describe, expect, it } from 'vitest'

import {
  FIELD_FACTS_MAX_CHARS,
  cutAtBoundary,
  parseFactsAnswer,
  unverifiedFactNames
} from './newsSentimentFactsExtraction'

/** 真库那条（2026-12-09，CoinDesk）：正文写 Google Quantum AI ＋ KTH，事实句写成「中国研究人员」。 */
const QUANTUM_BODY = [
  'Google researchers estimate future quantum computers could expose a bitcoin private key in 21 seconds.',
  'Researchers at Google Quantum AI and Sweden’s KTH Royal Institute of Technology estimate that a network',
  'of future quantum computers could recover a bitcoin private key in just 21 seconds.'
].join(' ')

describe('unverifiedFactNames：事实句里的名字在正文中找不到原词', () => {
  it('把编出来的主体记下来，正文里有的名字不记', () => {
    const fact = '中国研究人员估计未来量子计算机可在21秒内破解比特币密钥，该研究由Google量子AI和瑞典KTH皇家理工学院发表。'
    const names = unverifiedFactNames(fact, QUANTUM_BODY)
    expect(names).toContain('中国研究人员')
    expect(names).not.toContain('Google')
  })

  it('媒体名换成另一个（正文 Fortune，事实句写福布斯）也记下来', () => {
    const body = 'According to ChainCatcher citing Fortune, Exa has completed a $500 million Series D round.'
    const fact = '据ChainCatcher援引福布斯报道，Exa完成5亿美元D轮融资。'
    const names = unverifiedFactNames(fact, body)
    expect(names).toContain('福布斯')
    expect(names).not.toContain('ChainCatcher')
  })

  it('内部 slug 混进事实句要记下来（真库：reported by binance-square-news）', () => {
    const body = 'BNB Chain announced on X that issuers can use optional native blacklist controls.'
    const fact = 'BNB Chain announced on X issuer features for CAS20 transfers, reported by binance-square-news'
    expect(unverifiedFactNames(fact, body)).toContain('binance-square-news')
  })

  it('名字都在正文里时是空数组（核过、没问题，不是「没核过」）', () => {
    const body = 'K33 Head of Research Vetle Lunde said bitcoin likely reached its cycle low.'
    const fact = 'K33 研究主管 Vetle Lunde 称比特币可能已见周期低点。'
    expect(unverifiedFactNames(fact, body)).toEqual([])
  })
})

describe('cutAtBoundary：事实段超长时切在分句边界，不切在半个词上', () => {
  it('不在英文单词中间切断（切点后面紧跟分隔符，不是半个词）', () => {
    const text = 'K33 Head of Research Vetle Lunde said bitcoin likely reached its cycle low after last week’s 22.6% selloff, as BTC rebounded from around $41,000 to about $49,750 on Wednesday'
    const cut = cutAtBoundary(text, 100)
    expect(cut.length).toBeLessThanOrEqual(100)
    expect(text.startsWith(cut)).toBe(true)
    // 关键判据：切点之后的原字符必须是分隔符（空格或标点）——硬切会落在字母上，切出半个词。
    const next = text[cut.length]
    expect(next === undefined || /[\s,.;:!?]/.test(next)).toBe(true)
  })

  it('优先切在句末标点', () => {
    const text = '第一句事实到此结束。第二句还有很长很长的一段内容需要被切掉，不应该出现在结果里。'
    expect(cutAtBoundary(text, 12)).toBe('第一句事实到此结束。')
  })

  it('不超过上限，短文本原样返回', () => {
    expect(cutAtBoundary('很短的一句', 120)).toBe('很短的一句')
    expect(cutAtBoundary('一二三四五六七八九十', 5).length).toBeLessThanOrEqual(5)
  })
})

describe('parseFactsAnswer：事实段带上未核名字，超长按边界切', () => {
  it('名字对不上时带上名单，句子照发（不丢输出、不判失败）', () => {
    const answer = [
      'facts: 中国研究人员估计未来量子计算机可在21秒内破解比特币密钥，该研究由Google量子AI和瑞典KTH皇家理工学院发表。',
      'quotes: Google researchers estimate future quantum computers could expose a bitcoin private key in 21 seconds.'
    ].join('\n')
    const parsed = parseFactsAnswer(answer, QUANTUM_BODY)
    expect(parsed?.namesUnverified).toContain('中国研究人员')
    expect(parsed?.text).toContain('21秒')
  })

  it('引句与名字都核得住时名单为空', () => {
    const answer = [
      'facts: K33 研究主管 Vetle Lunde 称比特币可能已见周期低点。',
      'quotes: K33 Head of Research Vetle Lunde said bitcoin likely reached its cycle low.'
    ].join('\n')
    const parsed = parseFactsAnswer(answer, QUANTUM_BODY)
    expect(parsed?.namesUnverified).not.toContain('K33')
  })

  it('超长的事实段按边界切到上限以内', () => {
    const long = `facts: ${'这是一个很长的事实句，'.repeat(20)}\nquotes: quote`
    const parsed = parseFactsAnswer(long, 'quote')
    expect(parsed?.text.length).toBeLessThanOrEqual(FIELD_FACTS_MAX_CHARS)
    expect(parsed?.text.endsWith('，')).toBe(false)
  })
})
