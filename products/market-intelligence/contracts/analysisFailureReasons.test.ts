import { describe, expect, it } from 'vitest'

import { analysisFailureReasonOf, analysisOutputShapeSections } from './analysisFailureReasons'

/**
 * 失败原因的分档（用户 2026-11-30）：读者要看得懂「这次为什么失败」，而不是一句罐头话。
 *
 * 判据是**数据**：`failure_detail_code` 是写入时的事实记录，这里只把它读成一条可解释的形状；
 * 不读句子、不猜成因。空 detail 是「旧版本没记」，不是「没原因」。
 */
describe('analysisFailureReasonOf', () => {
  it('names the section the model got wrong and the keys that section requires', () => {
    expect(analysisFailureReasonOf('shape:knownFacts')).toEqual({
      kind: 'shape-section',
      section: 'knownFacts',
      requiredKeys: analysisOutputShapeSections.knownFacts
    })
    // 表就是唯一出处：这里不手抄一份键名，改了表这条跟着变。
    expect(analysisFailureReasonOf('shape:knownFacts')).toMatchObject({
      requiredKeys: ['factId', 'statement', 'evidenceRefIds']
    })
  })

  it('lists the missing and the extra top-level keys separately', () => {
    expect(analysisFailureReasonOf('shape:top-level:missing-knownFacts,missing-scenarios')).toEqual({
      kind: 'shape-top-level',
      missing: ['knownFacts', 'scenarios'],
      extra: []
    })
    expect(analysisFailureReasonOf('shape:top-level:extra-newsImpact')).toEqual({
      kind: 'shape-top-level',
      missing: [],
      extra: ['newsImpact']
    })
  })

  it('keeps a rule code as a code rather than inventing a section', () => {
    // `analysis-missing-evidence` 的 detail 是规则码（哪个引用对不上），不是段落名。
    expect(analysisFailureReasonOf('fact-evidence-mismatch')).toEqual({ kind: 'code', code: 'fact-evidence-mismatch' })
    // 形状缺陷里没有段落的那两种也不许当成段落。
    expect(analysisFailureReasonOf('shape:not-an-object')).toEqual({ kind: 'code', code: 'shape:not-an-object' })
  })

  it('treats an empty detail as "not recorded", never as "no reason"', () => {
    expect(analysisFailureReasonOf(null)).toEqual({ kind: 'not-recorded' })
    expect(analysisFailureReasonOf(undefined)).toEqual({ kind: 'not-recorded' })
    expect(analysisFailureReasonOf('   ')).toEqual({ kind: 'not-recorded' })
  })
})
