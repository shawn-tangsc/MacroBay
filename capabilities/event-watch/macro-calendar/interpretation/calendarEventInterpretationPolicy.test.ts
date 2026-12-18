import { describe, expect, it } from 'vitest'

import {
  calendarInterpretationDataKey, calendarInterpretationTier, interpretationAllowedNumbers,
  interpretationCitesOnlyEnvelopeNumbers, interpretationTextFits
} from './calendarEventInterpretationPolicy'
import { buildCalendarInterpretationEnvelope } from './calendarEventInterpretationEnvelope'

/**
 * 解读的判据（R36 #34 第二半）：档门控、数据指纹、事实校验。
 *
 * 最重要的一条是**低档与未分级不生成**——产品定的预算是按档花的，低档也生成等于拿读者的钱
 * 买一段没人要的解读。第二条是「同一份数据只生成一次」：指纹只认展示串，源改了格式也算变了。
 */
const facts = {
  eventKey: 'US.CPI.RELEASE.2026-M10', title: '美国 10 月 CPI 年率', country: 'US', importance: 'high' as const,
  periodKey: '2026-M10', scheduledDate: '2026-11-13', scheduledAt: '2026-11-13T13:30:00.000Z',
  actual: '3.2%', previous: '3.0%', consensus: '3.1%', source: 'BLS'
}
const frozen = buildCalendarInterpretationEnvelope({ event: facts, history: [{ periodKey: '2026-M09', actual: '3.0%', previous: '2.9%' }] })

describe('calendarEventInterpretation: 档门控与指纹', () => {
  it('高档自动、中档点开、低档与未分级不生成', () => {
    expect(calendarInterpretationTier({ importance: 'high' })).toBe('auto')
    expect(calendarInterpretationTier({ importance: 'medium' })).toBe('on-open')
    expect(calendarInterpretationTier({ importance: 'low' })).toBe('never')
    // 未分级是「我们还没判」，不是低——但两者都不花这笔钱。
    expect(calendarInterpretationTier({ importance: undefined })).toBe('never')
  })

  /**
   * **一级、二级也要自动出**（用户 2026-12-14：「出了 high，一级二级也都要」）。
   *
   * 两套档不是同一个东西：`importance_grade` 是重要性（我们判的），`tierOfMetricKey` 是指标分级
   * （19 号表落成的 164 个码）。真实库里 high 95 个码、tier1/2 115 个码、交集 73 个——所以判据是
   * **或**，不是拿一个替换另一个。红证：只认 high（把 tier 那行删掉）→ 下面 PPI 那条红。
   */
  it('一级/二级一律自动：PPI 年率是 medium 但二级 → auto；high 不受影响', () => {
    // 真库事实：`US.PPI.NSA.YOY` 的 importance_grade 是 medium，tier 是 2。
    expect(calendarInterpretationTier({ importance: 'medium', metricKey: 'US.PPI.NSA.YOY' })).toBe('auto')
    // 一级同样 auto（CPI 年率 one 级）。
    expect(calendarInterpretationTier({ importance: 'medium', metricKey: 'US.CPI.NSA.YOY' })).toBe('auto')
    // high 仍然 auto（哪怕指标没分级）。
    expect(calendarInterpretationTier({ importance: 'high', metricKey: 'US.SOMETHING.UNTIERED' })).toBe('auto')
    expect(calendarInterpretationTier({ importance: 'high' })).toBe('auto')
  })

  it('三级 / 未分级 / 表外辖区（加拿大）不因指标码变 auto', () => {
    // 三级不 auto：这不是「一级二级」，仍按重要性走。
    expect(calendarInterpretationTier({ importance: 'medium', metricKey: 'US.SOMETHING.TIER3' })).toBe('on-open')
    // 未分级且 medium → on-open（读者点开才生成）。
    expect(calendarInterpretationTier({ importance: 'medium', metricKey: 'CA.CONSUMER_PRICE.NONE.YOY' })).toBe('on-open')
    // 低档与未分级仍然 never，指标码不救它。
    expect(calendarInterpretationTier({ importance: 'low', metricKey: 'US.CPI.NSA.YOY' })).toBe('auto')
    expect(calendarInterpretationTier({ importance: undefined, metricKey: 'CA.CONSUMER_PRICE.NONE.YOY' })).toBe('never')
  })

  it('指纹只认展示串：同一组数同指纹，任何一项变化（含格式）都换指纹', () => {
    const base = { actual: '3.2%', consensus: '3.1%', previous: '3.0%' }
    expect(calendarInterpretationDataKey(base)).toBe(calendarInterpretationDataKey({ ...base }))
    expect(calendarInterpretationDataKey(base)).not.toBe(calendarInterpretationDataKey({ ...base, actual: '3.3%' }))
    expect(calendarInterpretationDataKey(base)).not.toBe(calendarInterpretationDataKey({ ...base, consensus: '' }))
    // 源把 3.20% 改写回 3.2%：数值相同，但不是同一份展示串，必须重写解读。
    expect(calendarInterpretationDataKey(base)).not.toBe(calendarInterpretationDataKey({ ...base, actual: '3.20%' }))
  })
})

describe('calendarEventInterpretation: 只查事实，不查句式', () => {
  it('引用信封里的数字可以，自己算一个出来就是 fact-mismatch', () => {
    expect(interpretationCitesOnlyEnvelopeNumbers('美国 10 月 CPI 年率 3.2%，高于预期的 3.1%。', frozen.envelope)).toBe(true)
    expect(interpretationCitesOnlyEnvelopeNumbers('CPI 年率 3.2%，比预期高 0.1 个百分点。', frozen.envelope)).toBe(false)
    expect(interpretationCitesOnlyEnvelopeNumbers('折年率 4.4%。', frozen.envelope)).toBe(false)
  })

  it('按数值比、并按正文小数位取整：原始值 76.43 与展示串 76.4% 都算有出处', () => {
    /* 用户 2026-12-09 报的那类：源给 76.43，展示串印成 76.4%，模型写 76.43 被判编造。 */
    const envelope = {
      event: { key: 'US.X.2026-11', title: '消费者信心', country: 'US', importance: 'medium', period: '2026-11', releaseDate: '2026-12-09', source: 'x' },
      values: { actual: '76.4%' },
      numeric: { actual: 76.43 }
    }
    expect(interpretationCitesOnlyEnvelopeNumbers('消费者信心 76.43%，高于预期。', envelope)).toBe(true)
    expect(interpretationCitesOnlyEnvelopeNumbers('消费者信心 76.4%，高于预期。', envelope)).toBe(true)
    // 没出处的数照样拒：76.5 不在信封里，也不是 76.43 按一位小数的样子。
    expect(interpretationCitesOnlyEnvelopeNumbers('消费者信心 76.5%，高于预期。', envelope)).toBe(false)
    // 只有原始值、没有展示串时，正文写少一位也要认：76.43 按一位小数就是 76.4。
    const rawOnly = {
      event: { key: 'US.X.2026-11', title: '消费者信心', country: 'US', importance: 'medium', period: '2026-11', releaseDate: '2026-12-09', source: 'x' },
      numeric: { actual: 76.43 }
    }
    expect(interpretationCitesOnlyEnvelopeNumbers('消费者信心 76.4%，高于预期。', rawOnly)).toBe(true)
  })

  it('允许集来自信封里的值、期次与标题，不是一张词表', () => {
    const allowed = interpretationAllowedNumbers(frozen.envelope)
    expect(allowed.has('3.2')).toBe(true)
    expect(allowed.has('2026')).toBe(true) // 期次里的年份是事实
    expect(allowed.has('10')).toBe(true) // 标题「10 月」是事实
    expect(allowed.has('4.4')).toBe(false)
  })

  it('太短等于没写，太长是复述快照', () => {
    expect(interpretationTextFits('太短')).toBe(false)
    expect(interpretationTextFits('美国 10 月 CPI 年率 3.2%，高于预期，说明通胀仍有粘性。')).toBe(true)
    expect(interpretationTextFits('字'.repeat(601))).toBe(false)
  })
})