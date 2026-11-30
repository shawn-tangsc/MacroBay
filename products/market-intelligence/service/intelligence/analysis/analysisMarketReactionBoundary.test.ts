import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '../../../contracts/marketAnalysisContracts'
import { buildAnalysisMessages } from './analysisModelPrompt'

/**
 * `marketReaction` 只收「价格怎么反应」（2026-11-30 00:14 与 11-29 23:15 两条真实拒绝）。
 *
 * 那两次模型把 **funding-rate-percent、open-interest-change-24h-pct、open-interest-notional-usd、
 * fear-greed-index** 当成行情反应写了进去——它们不是行情事实，整份输出因此被拒。
 * 这里钉两件事：提示词里那句边界必须在；句子的断言不能只断「提到 marketReaction」，
 * 要断它把「只写价格反应」和「其余去哪」都说了——少半句，模型就还会塞。
 */
const asOf = '2026-11-30T00:14:00.000Z'

function systemPrompt(): string {
  const snapshot = {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'h1',
    profileId: 'market-analysis-v1', facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  } as unknown as EvidenceSnapshot
  return buildAnalysisMessages(snapshot).find(message => message.role === 'system')!.content
}

describe('marketReaction 的边界写在提示词里', () => {
  it('says the block is only about price reaction', () => {
    expect(systemPrompt()).toContain('marketReaction 只写「价格怎么反应」')
  })

  it('names the four things that were actually misplaced, and where they belong instead', () => {
    const prompt = systemPrompt()
    // 点名那四类：只说「只写价格」不够，模型会把费率/持仓当价格衍生品。
    for (const misplaced of ['费率', '持仓', '情绪']) expect(prompt, misplaced).toContain(misplaced)
    // 并且给出去处，否则模型只知道「不许」，不知道「写哪」。
    expect(prompt).toContain('knownFacts')
    expect(prompt).toContain('supportingEvidence')
  })

  it('points the model at each fact’s own eligibility marker instead of a handle list', () => {
    // 规则从「去清单里比对句柄」改成「看这条事实自己的标记」：16:13 那次模型正是拿句柄比对
    // 之后挑错了三条（不可比的价格事实）。标记由 `isMarketReactionFact` 逐条算，与校验器同一判据。
    const prompt = systemPrompt()
    expect(prompt).toContain('marketReactionEligible')
    expect(prompt).toContain('只有标为 `true` 的事实能进这一块')
  })
})
