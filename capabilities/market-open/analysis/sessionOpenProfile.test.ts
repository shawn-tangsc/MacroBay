import { describe, expect, it } from 'vitest'

import { sessionOpenProfile } from './sessionOpenProfile'

/**
 * 盘口档位配置（迁移自产品 `analysisSessionProfiles.test.ts` 的盘口两例）：
 * 问数与骨架、四段顺序、以及判断那一问自带价格窗口（不能从上一问借数）。
 */
describe('盘口档位配置', () => {
  it('盘口：五问 + 可选观点卡问，前两问骨架，四段按读者顺序', () => {
    expect(sessionOpenProfile.questions.map(q => q.id)).toEqual(['previous', 'judgement', 'expectation', 'plan', 'chip', 'postCard'])
    expect(sessionOpenProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['previous', 'judgement'])
    // 顺序与 skill 一致：过去 8 小时 → 原因 → 后面 8 小时 → 动作（2026-12-09 修正）。
    expect(sessionOpenProfile.narrative.sections.map(s => s.key)).toEqual(['previous', 'judgement', 'expectation', 'plan'])
    expect(sessionOpenProfile.triggerBrief).toBeUndefined()
  })

  /**
   * 用户 2026-12-09 09:5x（辰龙两笔真机失败）：判断那一问只给了持仓/费率/ETF/恐惧贪婪/偏斜，
   * **没有价格窗口**——模型想说「这波上涨由空头回补带动」，只能从第一问借 `2.28%`，
   * 而当时校验按单问切片比对，于是真数被判成编造。
   * 这一问本来就要说「由什么带动」，价格必须自己看得见。
   */
  it('可选 postCard 问排在五问之后：非 fatal、不带读数，题面写清送/不送与六条高门槛', () => {
    const postCard = sessionOpenProfile.questions.find(q => q.id === 'postCard')!
    expect(postCard).toMatchObject({ shape: 'prose', fatal: false, metrics: [] })
    expect(postCard.family).toBeUndefined()
    expect(postCard.recentEvents).toBeUndefined()
    expect(postCard.zh).toContain('回答观点卡正文＝你决定送')
    expect(postCard.zh).toContain('回答「不送」或留空＝不送')
    expect(postCard.zh).toContain('六条高门槛同时满足才送')
    expect(postCard.zh).toContain('宁缺毋滥')
    for (const piece of [
      '有明确判断', '期限 / 催化 / 关键位', '2–4 个带截至时刻与出处的可核读数',
      '失效条件 / 什么算看错', 'BTC/ETH 或美股/宏观级', '正在发生具体大风险/大机会',
      '与上次比有变化 / 新催化 / 反常识', '动钱 / 防亏 / 改判断',
      '例行「震荡/轻仓等确认」', '只复述读数 / 刚公布数据 / 日报式更新',
      '单币种小币 / 小众事件', '与上次同判断且无变化',
      '约 300 字', '8 小时有效窗口', '酉鸡 · 跨资产策略师', '不设字数 / 措辞门禁', '巳蛇初读'
    ]) expect(postCard.zh, piece).toContain(piece)
    // 不进四段正文：narrative.sections 不引用 postCard。
    for (const section of sessionOpenProfile.narrative.sections) {
      expect(section.from).not.toContain('postCard')
    }
  })

  it('盘口第二问自己带价格窗口：讲「这波由什么带动」不能只给持仓', () => {
    const judgement = sessionOpenProfile.questions.find(question => question.id === 'judgement')
    const metrics = judgement?.metrics ?? []
    expect(metrics).toContain('price-return-8h')
    expect(metrics).toContain('price-return-24h')
    expect(metrics).toContain('relative-return-2h')
    // 持仓与费率仍在（它们是「由什么带动」的另一半），不是被替换掉。
    expect(metrics).toContain('open-interest-change-24h-pct')
    expect(metrics).toContain('funding-rate-percent')
  })
})
