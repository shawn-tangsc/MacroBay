import { describe, expect, it } from 'vitest'

import { correctKnownProperNames, KNOWN_PROPER_NAMES } from './newsSentimentProperNames'

/**
 * 专名校正（2026-12-13）：BlackRock 被译成「黑石」——那是另一家公司（Blackstone）。
 *
 * 这条**不是**用词表卡模型输出：模型照常翻译、照常落库；这里只把「原文与实体都说明是 BlackRock，
 * 译文却写了属于 Blackstone 的中文名」这一个已知事实错误改过来。表外的名字一律不动。
 */
describe('correctKnownProperNames', () => {
  it('原文是 BlackRock、译文写成「黑石」→ 换成贝莱德', () => {
    expect(correctKnownProperNames({
      englishTitle: "BlackRock's IBIT Forms Second Death Cross as Holders Face 40% Losses",
      chineseTitle: '黑石IBIT形成第二次死亡交叉，持有者面临40%亏损',
      entities: ['IBIT', 'Bitcoin', 'BlackRock']
    })).toBe('贝莱德IBIT形成第二次死亡交叉，持有者面临40%亏损')
  })

  it('原文确实是 Blackstone 时「黑石」不动（那是正确译名）', () => {
    expect(correctKnownProperNames({
      englishTitle: 'Blackstone adds bitcoin exposure through its credit fund',
      chineseTitle: '黑石通过其信贷基金增加比特币敞口',
      entities: ['Blackstone']
    })).toBe('黑石通过其信贷基金增加比特币敞口')
  })

  it('两个名字同时在场时不校正——那一次替换可能改错对象', () => {
    const title = 'BlackRock and Blackstone both expand bitcoin products'
    expect(correctKnownProperNames({
      englishTitle: title,
      chineseTitle: '黑石与贝莱德都在扩张比特币产品',
      entities: ['BlackRock', 'Blackstone']
    })).toBe('黑石与贝莱德都在扩张比特币产品')
  })

  it('表外名字一律不动；没有命中时返回同一段文字', () => {
    const chinese = '某交易所上线新交易对'
    expect(correctKnownProperNames({ englishTitle: 'Some exchange lists a new pair', chineseTitle: chinese }))
      .toBe(chinese)
  })

  it('ETF 代码保持原样（校正不碰字母）', () => {
    expect(correctKnownProperNames({
      englishTitle: "BlackRock's IBIT and FBTC see outflows",
      chineseTitle: '黑石的 IBIT 与 FBTC 出现净流出',
      entities: ['BlackRock', 'IBIT', 'FBTC']
    })).toBe('贝莱德的 IBIT 与 FBTC 出现净流出')
  })

  it('表是闭集：每条都有英文名与中文名，错译项只收「另一家实体」的情况', () => {
    for (const name of KNOWN_PROPER_NAMES) {
      expect(name.english.length).toBeGreaterThan(1)
      expect(name.chinese.length).toBeGreaterThan(0)
    }
    expect(KNOWN_PROPER_NAMES.find((name) => name.english === 'BlackRock')?.chinese).toBe('贝莱德')
  })
})
