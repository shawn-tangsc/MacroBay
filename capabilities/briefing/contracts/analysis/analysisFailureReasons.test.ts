import { describe, expect, it } from 'vitest'

import { analysisFailureReasonOf, analysisOutputShapeSections } from '@capabilities/briefing/browser'
import { analysisPromptSchemaExample } from '@platform/ai/analysis-run/prompt/outputLanguage'
import { marketAnalysisValidationPolicy } from '@capabilities/shared-contracts'

/**
 * 失败原因的分档（用户 2026-11-30）：读者要看得懂「这次为什么失败」，而不是一句罐头话。
 *
 * 判据是**数据**：`failure_detail_code` 是写入时的事实记录，这里只把它读成一条可解释的形状；
 * 不读句子、不猜成因。空 detail 是「旧版本没记」，不是「没原因」。
 */
describe('failure detail that is not a code never reaches the reader', () => {
  it('turns a raw instant into the generic missing-evidence sentence', () => {
    // 2026-12-06 真机：`failure_detail_code` 被写成 ISO 时刻，界面直接当句子显示。
    expect(analysisFailureReasonOf('2026-12-06T00:00:00.000Z'))
      .toEqual({ kind: 'code', code: 'analysis-missing-evidence' })
    expect(analysisFailureReasonOf('mi-ar-88f1f379')).toEqual({ kind: 'code', code: 'analysis-missing-evidence' })
    expect(analysisFailureReasonOf('2026-12-06')).toEqual({ kind: 'code', code: 'analysis-missing-evidence' })
    // 具名码照旧原样交给文案表。
    expect(analysisFailureReasonOf('analysis-raw-instant-in-body')).toEqual({ kind: 'code', code: 'analysis-raw-instant-in-body' })
    expect(analysisFailureReasonOf('shape:knownFacts')).toMatchObject({ kind: 'shape-section', section: 'knownFacts' })
  })
})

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

/**
 * 盘口五问的 detail 是 `dialogue-<哪一问>:<什么原因>`（2026-12-06 真机：
 * `dialogue-previous:timeout`）。它必须被解析成两段，而不是当成一个不明符号码原样上屏。
 */
describe('dialogue-<question>:<reason>', () => {
  it('splits into the question and the reason', () => {
    expect(analysisFailureReasonOf('dialogue-previous:timeout'))
      .toEqual({ kind: 'dialogue', question: 'previous', reason: 'timeout' })
    expect(analysisFailureReasonOf('dialogue-chip:empty-answer'))
      .toEqual({ kind: 'dialogue', question: 'chip', reason: 'empty-answer' })
  })

  it('leaves other detail shapes alone', () => {
    expect(analysisFailureReasonOf('shape:conclusion')).toMatchObject({ kind: 'shape-section' })
    expect(analysisFailureReasonOf('http-429')).toEqual({ kind: 'code', code: 'http-429' })
  })
})

describe('盘口某一问失败：要能说出「哪个数」', () => {
  /**
   * 用户 2026-12-08 07:3x：失败行只写「输出和证据对不上」，看不出是哪一问、哪个数。
   * 写入侧改成 `dialogue-<哪一问>:<什么原因>:<命中的值>`，读侧必须把它解出来。
   */
  it('reads the value out of dialogue-<question>:<reason>:<value>', () => {
    expect(analysisFailureReasonOf('dialogue-judgement:number-not-traced:3.7%')).toEqual({
      kind: 'dialogue', question: 'judgement', reason: 'number-not-traced', value: '3.7%'
    })
    // 没有值的老行照旧解，不许多一个键。
    expect(analysisFailureReasonOf('dialogue-previous:timeout')).toEqual({ kind: 'dialogue', question: 'previous', reason: 'timeout' })
    // 值里带冒号也不许把原因切坏（只按第一个冒号分）。
    expect(analysisFailureReasonOf('dialogue-plan:number-not-traced:建议：分批')).toMatchObject({
      question: 'plan', reason: 'number-not-traced', value: '建议：分批'
    })
  })
})

/**
 * 接管自 `analysis-runtime/analysisOutputShapeSections.guard.test.ts`（2026-12-22 迁走）。
 * 读者看到的「这一块要求哪些键」必须与提示词给模型的那份示例逐字一致。
 */
describe('段落键表与提示词示例对账（原 analysisOutputShapeSections.guard）', () => {
  const example = analysisPromptSchemaExample(marketAnalysisValidationPolicy) as Record<string, unknown>

  it.each(Object.entries(analysisOutputShapeSections))('%s', (section, requiredKeys) => {
    const value = example[section]
    if (!Array.isArray(value) && value !== null && typeof value === 'object') {
      expect([...requiredKeys].sort()).toEqual(Object.keys(value as Record<string, unknown>).sort())
      return
    }
    if (!Array.isArray(value) || typeof value[0] === 'string') {
      expect(requiredKeys).toEqual([])
      return
    }
    const item = value[0]
    expect(item !== null && typeof item === 'object').toBe(true)
    expect([...requiredKeys].sort()).toEqual(Object.keys(item as Record<string, unknown>).sort())
  })
})
