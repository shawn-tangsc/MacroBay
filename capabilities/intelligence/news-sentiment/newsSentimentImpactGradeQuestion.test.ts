import { describe, expect, it } from 'vitest'

import { parseImpactGradeAnswer } from './newsSentimentImpactGradeQuestion'
import { IMPACT_GRADE_ANSWER_FORMAT, magnitudeSystemFor } from './newsSentimentMagnitudePrompt'
import { NEWS_SENTIMENT_EVENT_KINDS } from '../schema/newsSentiment'

/** 清单式那一问（2026-12-15）：六行键值、S1–S4 各带一句依据；缺项不猜。 */
describe('量级清单问答', () => {
  it('标准答案：四项 + 两个独立字段全解出，依据按行收下', () => {
    const parsed = parseImpactGradeAnswer(
      ['S1=3 | 原文写 12 亿美元', 'S2=2 | 一个板块', 'S3=1 | 改了平台运营', 'S4=0 | 日常', 'S5=3 | 3小时前', 'systemic=是', 'sensitivity=高'].join('\n')
    )
    expect(parsed).toEqual({
      s1: 3,
      s2: 2,
      s3: 1,
      s4: 0,
      s5: 3,
      systemic: true,
      sensitivity: 'high',
      evidences: { s1: '原文写 12 亿美元', s2: '一个板块', s3: '改了平台运营', s4: '日常', s5: '3小时前' },
      segments: 7
    })
  })

  it('缺一项只缺那项，其它照留（不判整条失败、不拿 0 顶）', () => {
    const parsed = parseImpactGradeAnswer(['S1=', 'S2=2 | 一个平台', 'S3=1', 'S4=0', 'systemic=否', 'sensitivity=中'].join('\n'))
    expect(parsed.s1).toBeUndefined()
    expect(parsed.s2).toBe(2)
    expect(parsed.s3).toBe(1)
    expect(parsed.systemic).toBe(false)
    expect(parsed.sensitivity).toBe('medium')
  })

  it('越界 / 非整数一律当没答；英文取值也收', () => {
    const parsed = parseImpactGradeAnswer(['S1=5 | 越界', 'S2=1.5', 'S3=3', 'S4=2', 'systemic=no', 'sensitivity=HIGH'].join('\n'))
    expect(parsed.s1).toBeUndefined()
    expect(parsed.s2).toBeUndefined()
    expect(parsed.s3).toBe(3)
    expect(parsed.systemic).toBe(false)
    expect(parsed.sensitivity).toBe('high')
  })

  it('题面写成 7 行键值格式，五小项各 0–3 且带依据', () => {
    const text = magnitudeSystemFor('exploit')
    for (const line of IMPACT_GRADE_ANSWER_FORMAT) expect(text).toContain(line)
    expect(text).toContain('S1 规模：0 原文没有任何金额或数量')
    expect(text).toContain('五个小项各判各的整数，互不推导')
    expect(text).toContain('不要编一个数')
    // 按类参考只在有该类内容时出现
    expect(text).toContain('这一类的「重大」')
    // capital-flow 只有锚点、没有真实例子（产品经理标明真库零行，不编）
    expect(magnitudeSystemFor('capital-flow')).toContain('这一类的「重大」')
    expect(magnitudeSystemFor('capital-flow')).not.toContain('这一类的真实例子')
  })

  it('eventKind（13 类写回）：闭集内收下并带依据，闭集外/缺席当没答', () => {
    const ok = parseImpactGradeAnswer([
      'S1=1 | 一笔融资', 'S2=1 | 一家公司', 'S3=0 | 一次性事件', 'S4=0 | 日常', 'S5=3 | 3 小时前',
      'systemic=否', 'sensitivity=中', 'eventKind=corporate | 公司完成 2 亿美元融资'
    ].join('\n'))
    expect(ok.eventKind).toBe('corporate')
    expect(ok.eventKindReason).toBe('公司完成 2 亿美元融资')
    expect(ok.segments).toBe(8)

    const alias = parseImpactGradeAnswer('event_kind=corporate | 公司动作\nS1=0')
    expect(alias.eventKind).toBe('corporate')

    const outside = parseImpactGradeAnswer('eventKind=not-a-kind | 自造类')
    expect(outside.eventKind).toBeUndefined()
    const absent = parseImpactGradeAnswer('S1=0 | 无金额')
    expect(absent.eventKind).toBeUndefined()
  })

  it('第一问也问 13 类事件类：格式行 + 每类判据/边界/反例都在题面', () => {
    const text = magnitudeSystemFor(undefined)
    expect(IMPACT_GRADE_ANSWER_FORMAT).toContain('eventKind=13 类之一 | 一句依据')
    expect(text).toContain('严格按下面 8 行回答')
    for (const kind of NEWS_SENTIMENT_EVENT_KINDS) expect(text).toContain(`${kind} = `)
    expect(text).toContain('类间边界')
    expect(text).toContain('真库反例')
    expect(text).toContain('都套不上就写 other')
  })
})
