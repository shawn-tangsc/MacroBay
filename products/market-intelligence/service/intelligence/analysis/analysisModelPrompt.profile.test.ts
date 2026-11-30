import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '../../../contracts/marketAnalysisContracts'
import { analysisProfileTexts } from '../../../contracts/analysisProfileTexts'
import { analysisProfilesByModuleId } from '../../../contracts/analysisProfiles'
import { buildAnalysisMessages } from './analysisModelPrompt'
import { MARKET_ANALYSIS_SHARED_RULES_HEADING } from './analysisSharedRules'

/**
 * 导读只投一节（用户 2026-11-28）。
 *
 * 判据不是「加了一段文字」，而是**别的来源那一节一个字都不许出现**：混进来的话，结论会拿另一条
 * 线的口径起笔，而这种错在界面上看不出来——读者只会觉得这篇写得不对劲。
 */
const asOf = '2026-11-28T10:00:00.000Z'

function snapshot(): EvidenceSnapshot {
  return {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'h1',
    profileId: 'market-analysis-v1', facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  } as unknown as EvidenceSnapshot
}

function systemPrompt(profile?: Readonly<{ id: string; text: string }>): string {
  return buildAnalysisMessages(snapshot(), [], undefined, undefined, profile === undefined ? {} : { profile })
    .find(message => message.role === 'system')!.content
}

/** 一节正文的首句：用它判断「这一节在不在」。 */
function firstLine(file: string): string {
  return analysisProfileTexts[file as keyof typeof analysisProfileTexts].trim().split('\n')[0]!.trim()
}

describe('导读只投一节', () => {
  it('puts the market-state section in and leaves the calendar section out', () => {
    const marketState = analysisProfilesByModuleId['market-state']
    const prompt = systemPrompt({ id: marketState.id, text: analysisProfileTexts[marketState.file as keyof typeof analysisProfileTexts] })
    expect(prompt).toContain(marketState.id)
    expect(prompt).toContain(analysisProfileTexts['01-market-state.md'].trim().split('\n')[0]!.trim())
    expect(prompt).not.toContain(firstLine('08-macro-calendar.md'))
  })

  it('does the opposite for the calendar section', () => {
    const calendar = analysisProfilesByModuleId['macro-calendar']
    const prompt = systemPrompt({ id: calendar.id, text: analysisProfileTexts[calendar.file as keyof typeof analysisProfileTexts] })
    expect(prompt).toContain(calendar.id)
    expect(prompt).toContain(firstLine('08-macro-calendar.md'))
    expect(prompt).not.toContain(firstLine('01-market-state.md'))
  })

  it('reads the profile before the shared rules, so it actually shapes the body', () => {
    // 用户 2026-11-30：三条来源的正文几乎一样。位置就是权重——导读必须在骨架之前。
    const profile = analysisProfilesByModuleId['macro-calendar']
    const prompt = systemPrompt({ id: profile.id, text: analysisProfileTexts[profile.file as keyof typeof analysisProfileTexts] })
    const profileAt = prompt.indexOf(profile.id)
    const rulesAt = prompt.indexOf(MARKET_ANALYSIS_SHARED_RULES_HEADING)
    expect(profileAt).toBeGreaterThanOrEqual(0)
    expect(rulesAt).toBeGreaterThanOrEqual(0)
    expect(profileAt).toBeLessThan(rulesAt)
    // 并且明确要求按这一节的必答问题组织、第一句先说触发物。
    expect(prompt).toContain('按这一节的「必答问题」组织')
    expect(prompt).toContain('触发物')
    // 用户 2026-11-30：要「有人跑来告诉你」，不是分析稿——三件事缺一不可。
    expect(prompt).toContain('刚发现了什么')
    expect(prompt).toContain('对读者意味着什么')
    expect(prompt).toContain('什么时候算我错')
  })

  it('refuses a profile whose text is missing instead of quietly falling back to the skeleton', () => {
    // 路由给了档、正文却空 = 装配错。宁可红一次，也不静默降级。
    expect(() => systemPrompt({ id: '01-market-state@1', text: '   ' })).toThrow('analysis-profile-text-missing')
  })

  it('adds nothing when no profile was selected (an unknown origin is a normal path)', () => {
    expect(systemPrompt()).not.toContain('本次导读')
  })
})
