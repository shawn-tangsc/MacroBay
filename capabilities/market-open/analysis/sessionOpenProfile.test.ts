import { describe, expect, it } from 'vitest'

import { sessionOpenProfile } from './sessionOpenProfile'

/**
 * 盘口档位配置（迁移自产品 `analysisSessionProfiles.test.ts` 的盘口两例）：
 * 问数与骨架、四段顺序、以及判断那一问自带价格窗口（不能从上一问借数）。
 */
describe('盘口档位配置', () => {
  it('盘口：五问，前两问骨架，四段按读者顺序', () => {
    expect(sessionOpenProfile.questions.map(q => q.id)).toEqual(['previous', 'judgement', 'expectation', 'plan', 'chip'])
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
