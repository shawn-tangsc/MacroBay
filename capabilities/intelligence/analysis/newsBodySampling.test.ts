import { describe, expect, it } from 'vitest'

import {
  NEWS_ANALYSIS_BODY_BUDGET,
  NEWS_ENRICH_BODY_BUDGET,
  sampleNewsBody,
  sliceNewsBodyHead
} from './newsBodySampling'
import { newsWeightedScoreQuestion, interestRelevanceOfWeightedScoreAnswer } from './newsWeightedScore'

const paragraph = (index: number) => `第 ${index} 段：这是一段长度中等的市场报道正文，用来把文本撑到超过预算上限。`

describe('newsBodySampling：长文头中尾采样（r57 P1-1）', () => {
  it('不超预算原样返回（字节不变）', () => {
    const short = '短报道：公司宣布回购 5 亿美元。'
    expect(sampleNewsBody(short, NEWS_ANALYSIS_BODY_BUDGET)).toBe(short)
  })

  it('超过 4000 字且结论在结尾：旧 slice(0,4000) 看不到结论，采样后看得到', () => {
    const paragraphs = Array.from({ length: 120 }, (_, index) => paragraph(index))
    const tailConclusion = '【结尾结论】公司同时下调全年营收指引至 3.2 亿美元。'
    const long = `${paragraphs.join('\n\n')}\n\n${tailConclusion}`
    expect(long.length).toBeGreaterThan(NEWS_ANALYSIS_BODY_BUDGET)
    const oldHead = sliceNewsBodyHead(long, NEWS_ANALYSIS_BODY_BUDGET)
    expect(oldHead).not.toContain('结尾结论')
    const sampled = sampleNewsBody(long, NEWS_ANALYSIS_BODY_BUDGET)
    expect(sampled).toContain('结尾结论')
    expect(sampled).toContain('第 0 段')
    expect(sampled).toContain('此处省略若干段')
    // 预算 + 两处省略标记；不显著超预算。
    expect(sampled.length).toBeLessThan(NEWS_ANALYSIS_BODY_BUDGET + 120)
  })

  it('段落边界优先：头段以完整段落结束，不为凑字切断段落', () => {
    const paragraphs = Array.from({ length: 60 }, (_, index) => paragraph(index))
    const sampled = sampleNewsBody(paragraphs.join('\n\n'), 300)
    const head = sampled.split('\n\n……')[0]!
    expect(head.endsWith('。')).toBe(true)
    expect(head.length).toBeLessThanOrEqual(300)
  })

  it('两档预算常量：题面 4000（沿用现状）、enrich 8000', () => {
    expect(NEWS_ANALYSIS_BODY_BUDGET).toBe(4000)
    expect(NEWS_ENRICH_BODY_BUDGET).toBe(8000)
  })
})

describe('第一问题面接入采样 + 关注相关度（r57 P1-1 / P1-3）', () => {
  it('长文结论在结尾：第一问题面采样后能看到结论', () => {
    const paragraphs = Array.from({ length: 120 }, (_, index) => paragraph(index))
    const long = `${paragraphs.join('\n\n')}\n\n【尾部数字】净流入 4.18 亿美元。`
    const question = newsWeightedScoreQuestion({ title: 'ETF 资金流', articleText: long })
    expect(question).toContain('【尾部数字】')
    expect(question).toContain('此处省略若干段')
  })

  it('无关注画像时题面字节一致（与空数组/缺省全等），有画像时才多一行', () => {
    const base = newsWeightedScoreQuestion({ title: 'a', articleText: 'b' })
    expect(newsWeightedScoreQuestion({ title: 'a', articleText: 'b', interestTopics: [] })).toBe(base)
    expect(base).toContain('按上面的 8 行格式回答')
    expect(base).not.toContain('关注相关度')
    const withProfile = newsWeightedScoreQuestion({ title: 'a', articleText: 'b', interestTopics: ['BTC', 'ETF'] })
    expect(withProfile).toContain('按上面的 9 行格式回答')
    expect(withProfile).toContain('关注相关度=0..10 的整数')
    expect(withProfile).toContain('你关注的方向：BTC；ETF')
  })

  it('关注相关度解析：0–10 整数才收；缺/越界/非整数 → undefined（不补 0）', () => {
    expect(interestRelevanceOfWeightedScoreAnswer('S1=2 | x\n关注相关度=8 | 与 BTC 相关')).toBe(8)
    expect(interestRelevanceOfWeightedScoreAnswer('关注相关度：0 | 不沾边')).toBe(0)
    expect(interestRelevanceOfWeightedScoreAnswer('关注相关度=10 | 高度相关')).toBe(10)
    expect(interestRelevanceOfWeightedScoreAnswer('关注相关度=11 | 越界')).toBeUndefined()
    expect(interestRelevanceOfWeightedScoreAnswer('关注相关度=abc')).toBeUndefined()
    expect(interestRelevanceOfWeightedScoreAnswer('S1=2 | 无这一行')).toBeUndefined()
  })
})
