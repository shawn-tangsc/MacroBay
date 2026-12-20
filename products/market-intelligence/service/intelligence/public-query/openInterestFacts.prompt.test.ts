import { describe, expect, it } from 'vitest'

import { fact } from '@capabilities/shared-contracts'
import type { AgentFact, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { buildAnalysisMessages } from '../analysis/analysisModelPrompt'

/**
 * 产品分析提示词里「持仓与费率组合态」那条规则：它测的是产品 `analysisModelPrompt` 的拼句行为，
 * 依赖产品提示词与合并词表，不能进能力包；投影部分随 `openInterestFacts.test.ts` 迁入本包。
 */
const asOf = '2026-10-29T00:00:00.000Z'
const at = (minutesAgo: number) => new Date(Date.parse(asOf) - minutesAgo * 60_000).toISOString()

const stateFact: AgentFact = fact('funding', 'BTC', 'positioning-state', 'deleveraging', null, 'binance-futures-positioning', at(15), asOf, 'comparable', 'latest', { identityFromEventOnly: true })

function snapshotWith(facts: readonly AgentFact[]): EvidenceSnapshot {
  return {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'h1',
    profileId: 'crypto-market-analysis-v1', facts, missingDomains: [], caveats: [], evidenceRefs: [],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  } as EvidenceSnapshot
}

function systemPrompt(facts: readonly AgentFact[]): string {
  return buildAnalysisMessages(snapshotWith(facts)).find(message => message.role === 'system')!.content
}

describe('open interest prompt rule', () => {
  it('appears only when a positioning state is actually in the snapshot', () => {
    expect(systemPrompt([stateFact])).toContain('持仓与费率组合态')
    expect(systemPrompt([])).not.toContain('持仓与费率组合态')
  })

  it('tells the model to quote both numbers and to keep the single-venue scope', () => {
    const prompt = systemPrompt([stateFact])
    expect(prompt).toContain('必须同时给出')
    expect(prompt).toContain('禁止写成「全网」')
  })
})
