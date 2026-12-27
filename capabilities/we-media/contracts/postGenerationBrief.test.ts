import { describe, expect, it } from 'vitest'

import { briefHandoffTextOf, briefShapeReadyOf, normalizeBrief } from './postGenerationBrief'
import { normalizeDeliveryFields, parsedDeliveryFieldsOf } from './postGenerationDeliveryFields'

const PACK = {
  version: 1,
  items: [{ ref: 'news:n1', kind: 'article', status: 'ok', content: '原文全文' }]
}
const BRIEF = {
  thesis: '拿着 stETH 的人不用动',
  evidence: ['来源 A 截至 10:00', '来源 B 截至 10:00'],
  reader: '同资产持有人，怕被赎回折价',
  numbers: { allow: ['3.27 亿美元'], forbid: ['不要拿两个数做换算'] }
}

describe('§9.60.2 初判 brief 归一形状（只做类型/键形状，不判内容）', () => {
  it('不是对象返回 null；对象四键恒在、缺的写 null；数组原样保序', () => {
    expect(normalizeBrief(undefined)).toBeNull()
    expect(normalizeBrief('自由文本')).toBeNull()
    expect(normalizeBrief([])).toBeNull()
    expect(normalizeBrief({ thesis: 'x' })).toEqual({
      thesis: 'x', evidence: null, reader: null, numbers: null
    })
    expect(normalizeBrief(BRIEF)).toEqual(BRIEF)
    expect(normalizeBrief({ numbers: { allow: ['a'] } })).toMatchObject({
      numbers: { allow: ['a'], forbid: null }
    })
    expect(normalizeBrief({ evidence: ['a', 5, 'b'] })?.evidence).toEqual(['a', 'b'])
  })

  it('briefShapeReadyOf 只看结构：四样齐（数组可为空）才 ready；缺项/空 thesis/空 reader/numbers 缺数组都 false', () => {
    expect(briefShapeReadyOf(BRIEF)).toBe(true)
    expect(briefShapeReadyOf({ ...BRIEF, evidence: [] })).toBe(true)
    expect(briefShapeReadyOf({ ...BRIEF, numbers: { allow: [], forbid: [] } })).toBe(true)
    expect(briefShapeReadyOf({ ...BRIEF, thesis: '' })).toBe(false)
    expect(briefShapeReadyOf({ ...BRIEF, thesis: null })).toBe(false)
    expect(briefShapeReadyOf({ ...BRIEF, evidence: null })).toBe(false)
    expect(briefShapeReadyOf({ ...BRIEF, reader: '   ' })).toBe(false)
    expect(briefShapeReadyOf({ ...BRIEF, numbers: null })).toBe(false)
    expect(briefShapeReadyOf({ ...BRIEF, numbers: { allow: ['a'] } })).toBe(false)
    expect(briefShapeReadyOf(null)).toBe(false)
  })

  it('briefHandoffTextOf 四组原样（缺项如实 null，不编）', () => {
    const text = briefHandoffTextOf(normalizeBrief(BRIEF))
    expect(text).toContain('观点一句：拿着 stETH 的人不用动')
    expect(text).toContain('来源 A 截至 10:00')
    expect(text).toContain('同资产持有人，怕被赎回折价')
    expect(text).toContain('3.27 亿美元')
    expect(text).toContain('不要拿两个数做换算')
    expect(briefHandoffTextOf(null)).toBe('null')
  })
})

describe('§9.60.2 初判字段表并集（旧 8 四键 + 三棒 brief/sourcePack）', () => {
  it('normalizeDeliveryFields(初判) 两套键恒在、缺的 null，多余键丢掉，brief/sourcePack 按形状归一', () => {
    const normalized = normalizeDeliveryFields('初判', {
      verdict: '能',
      brief: BRIEF,
      sourcePack: PACK,
      extra: '不该进'
    })
    expect(Object.keys(normalized ?? {}).sort()).toEqual(
      ['aspects', 'brief', 'form', 'reason', 'sourcePack', 'verdict'].sort()
    )
    expect(normalized).toMatchObject({ verdict: '能', reason: null, aspects: null, form: null })
    expect(normalized?.brief).toEqual(BRIEF)
    expect(normalized?.sourcePack).toMatchObject({ version: 1, items: [expect.objectContaining({ ref: 'news:n1' })] })
    expect(normalized).not.toHaveProperty('extra')
  })

  it('缺键/非对象 → brief、sourcePack 写 null；三棒只交 brief/sourcePack 也保留旧四键 null', () => {
    expect(normalizeDeliveryFields('初判', { brief: 'bad' })).toEqual({
      verdict: null, reason: null, aspects: null, form: null, brief: null, sourcePack: null
    })
    expect(normalizeDeliveryFields('初判', { brief: BRIEF, sourcePack: PACK })).toMatchObject({
      verdict: null, reason: null, aspects: null, form: null, brief: BRIEF
    })
  })

  it('parsedDeliveryFieldsOf(初判) 无 fields 时保留旧文本 verdict 解析并置 brief/sourcePack null（自由文本不猜四样）', () => {
    const parsed = parsedDeliveryFieldsOf('初判', '不写：事件已过时效')
    expect(parsed).toMatchObject({
      verdict: '不能', form: null, brief: null, sourcePack: null
    })
    expect(String(parsed?.reason)).toContain('事件已过时效')
    expect(parsedDeliveryFieldsOf('初判', '能，先别加仓')).toMatchObject({
      verdict: '能', form: 'opinion-comment', brief: null, sourcePack: null
    })
    expect(parsedDeliveryFieldsOf('初判', BRIEF.thesis)?.brief).toBeNull()
  })
})
