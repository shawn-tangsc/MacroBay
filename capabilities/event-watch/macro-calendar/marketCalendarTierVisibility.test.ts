import { describe, expect, it } from 'vitest'

import { filterVisibleByTier, isDecisionEventMetricKey } from './marketCalendarTierVisibility'

const entry = (metricKey: string) => ({ metricKey, item: metricKey })

describe('日历按分级收窄：只出一级二级，其余进计数行', () => {
  it('格子只写一级二级的名字，且最多两条；其余全部计入数字', () => {
    const employment = ['US.NONFARM.SA.CHANGE', 'US.UNEMPLOYMENT.SA.RATE', 'US.AHE.SA.MOM',
      'US.AHE.NSA.YOY', 'US.PARTICIPATION_RATE.SA.RATE', 'US.UNEMPLOYMENT_U6.SA.RATE',
      'US.REAL_AHE.NONE.MOM', 'US.REAL_AHE.NONE.YOY', 'US.GOVERNMENT_PAYROLLS.SA.CHANGE',
      'US.MANUFACTURING_PAYROLLS.SA.CHANGE', 'US.PRIVATE_PAYROLLS.SA.CHANGE',
      'US.AVERAGE_WEEKLY_HOURS.SA.LEVEL'].map(entry)
    const result = filterVisibleByTier(employment)
    // 提级后：一级 4（非农、失业率、时薪月率/年率）、二级 2（U6、参与率）、未分级 6。
    // 格子最多显示 2 条 → 露名字的是前两条一级；一二级超出 4 条进 hiddenTiered。
    expect(result.visible).toEqual(['US.NONFARM.SA.CHANGE', 'US.UNEMPLOYMENT.SA.RATE'])
    // **8 → 6 是分级清单变了（U6、参与率提二级），不是计数坏了**；数字从 8 变 8 同样对得上。
    expect(result.hiddenTiered).toBe(4)
    expect(result.hiddenUntiered).toBe(6)
    expect(result.hiddenTotal).toBe(10)
  })

  it('未标级的名字绝不出现在格子里，但一定计入数字（事件型与源内身份也算未标级）', () => {
    // PPI 年率 2026-12-07 已升二级，不能再拿它当「未分级」的例子——换成仍未来分级的码。
    const result = filterVisibleByTier([entry('US.GSCPI.NONE.LEVEL'), entry('evt.central-bank-speech'),
      entry('r-source-id'), entry('US.CPI.NSA.YOY')])
    expect(result.visible).toEqual(['US.CPI.NSA.YOY'])
    expect(result.hiddenUntiered).toBe(3)   // 数字不为 0 → 界面必须画出那行计数
  })

  it('数字必须对得上：露名字 + 计数 = 那一天的全部条目（一条都不许丢）', () => {
    const all = ['US.CPI.NSA.YOY', 'US.CORE_CPI.NSA.YOY', 'US.NONFARM.SA.CHANGE', 'US.PPI.NSA.YOY',
      'evt.central-bank-speech', 'US.MICHIGAN_SENTIMENT.NONE.LEVEL'].map(entry)
    const result = filterVisibleByTier(all)
    // 判据是恒等式：数字 + 已显示 = 当天总条数。
    expect(result.visible.length + result.hiddenTotal).toBe(all.length)
    // 一二级超出上限的部分要单独数出来，不能被混进「未分级」。
    expect(result.hiddenTiered).toBeGreaterThan(0)
  })

  /**
   * 「同一发布只出一条」的证据（架构师 2026-11-14 定，Chief 要求钉成用例）。
   *
   * 真实的库里就是这样：BEA 下一次同步会给**季调**码写行，而旧的**未季调**空行还留着
   * （同一个发布日、同一期次）。两个码是同一个概念的两个变体，影响程度一样，
   * 所以不能靠 tier 的高低区分；正确结果是**只有有源的那条露名字，另一条计入数字**。
   *
   * 这条能红的真情况：有人把未季调变体加回一级（日历上并排列出两条 PCE 年率），
   * 或者把「未分级」也放行（所有讲、库存一并涌进格子）。夹具里的两行是造的，不碰真库。
   */
  it('shows only the seasoned PCE row when one release carries both variants', () => {
    const sameRelease = [entry('US.CORE_PCE.NSA.YOY'), entry('US.CORE_PCE.SA.YOY')]
    const result = filterVisibleByTier(sameRelease)
    expect(result.visible).toEqual(['US.CORE_PCE.SA.YOY'])
    // 未季调那条没有静默消失：它在数字里，读者看到的「+1」就是它。
    expect(result.hiddenUntiered).toBe(1)
    expect(result.hiddenTotal).toBe(1)
    expect(result.visible.length + result.hiddenTotal).toBe(sameRelease.length)
  })
})

/**
 * 决议类事件的判据只有一处（用户 2026-11 定）：清单三个事件码 + 官方 FOMC 的码形
 * `US.FOMC.<日期>`。后者以前匹配不上，月格里议息那天永远没有名字——读者看不到「这天有议息」。
 */
describe('决议类事件的判据（一处，码形也算）', () => {
  it('matches both the event-code list and the dated official FOMC shape', () => {
    for (const key of ['evt.fomc', 'evt.policy-rate-decision', 'evt.monetary-policy-statement']) {
      expect(isDecisionEventMetricKey(key)).toBe(true)
    }
    expect(isDecisionEventMetricKey('US.FOMC.2026-12-09')).toBe(true)
    // 不是决议类的行一律不算：讲话、库存、普通指标都不能借这条口子挤名字位。
    for (const key of ['evt.monetary-policy-press-conference', 'evt.petroleum-inventories',
      'US.CPI.NSA.YOY', 'US.FOMC.', 'US.FOMC.2026-12']) {
      expect(isDecisionEventMetricKey(key)).toBe(false)
    }
  })

  /** 判红：把码形那条判据去掉，这一天就只剩数字、没有名字。 */
  it('keeps a dated FOMC row in the visible slot even when two indicators would fill it', () => {
    const items = [
      { metricKey: 'US.CPI.NSA.YOY', item: 'cpi' },
      { metricKey: 'US.NONFARM.SA.CHANGE', item: 'payrolls' },
      { metricKey: 'US.FOMC.2026-12-09', item: 'fomc' }
    ]
    const { visible, hiddenTiered } = filterVisibleByTier(items, { maximumVisible: 3 })
    expect(visible).toContain('fomc')
    expect(hiddenTiered).toBe(0)
  })
})
