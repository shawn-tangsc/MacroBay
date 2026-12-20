import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisPromptSpec } from '../contracts/hooks'
import type { MarketAnalysisReadableNames } from '../contracts/analysisReadableText'
import { buildAnalysisMessages } from './buildPrompt'

const asOf = '2026-10-06T00:00:00.000Z'

const vocabulary: MarketAnalysisReadableNames = {
  domain: { macro: '宏观' }, metric: { cpi: '指标' }, subject: {}, eventName: {},
  lifecycleState: {}, positioningState: {}, fearGreedBand: {}, comparability: {}, caveat: {}, term: {}
}

const snapshot: EvidenceSnapshot = {
  id: 'snapshot-1', schemaVersion: 3, eventGroupId: 'group-1', asOf, dataCutoff: asOf,
  snapshotHash: 'hash', profileId: 'profile-1', facts: [], missingDomains: [], caveats: [],
  evidenceRefs: [], sourceHealth: [], createdAt: asOf, policyVersion: 'policy.v1'
}

const spec: AnalysisPromptSpec = {
  profileId: 'profile-1',
  promptVersion: 'v1',
  skillVersion: 's1',
  outputSchemaVersion: 3,
  systemRules: ['领域规则一句。'],
  sections: [
    { id: 'profile', text: '题面导读。' },
    { id: 'slices', text: '读数切片。' }
  ],
  outputContract: '领域契约扩展。'
}

const callbacks = {
  isMarketReactionFact: () => false,
  marketReactionFactCoverageIncomplete: () => false,
  calendarEventKeyOfEvidenceRef: () => null
}

describe('platform prompt renderer', () => {
  it('renders the legacy shared skeleton and appends unmatched capability rules without the new sections', () => {
    const messages = buildAnalysisMessages({ spec, snapshot, language: 'zh-CN', vocabulary, callbacks })
    expect(messages).toHaveLength(2)
    expect(messages[0]!.role).toBe('system')
    const system = String(messages[0]!.content)
    expect(system.startsWith('你是数字货币市场分析器。')).toBe(true)
    expect(system).toContain('共享硬规则')
    expect(system).not.toContain('题面导读')
    expect(system).not.toContain('读数切片')
    expect(system).not.toContain('领域契约扩展。')
    expect(system).toContain('领域规则一句。')
    expect(system).toContain('字段结构如下')
    expect(messages[1]!.role).toBe('user')
    expect(JSON.parse(String(messages[1]!.content))).toMatchObject({ profileId: 'profile-1', facts: [] })
  })

  it('re-inserts a capability domain rule at its legacy slot position', () => {
    const messages = buildAnalysisMessages({
      spec: { ...spec, systemRules: ['**marketReaction 只写「价格怎么反应」**：示例规则。'] },
      snapshot,
      language: 'zh-CN',
      vocabulary,
      callbacks
    })
    const system = String(messages[0]!.content)
    expect(system.indexOf('**marketReaction 只写')).toBeGreaterThan(system.indexOf('字段结构如下'))
    expect(system.indexOf('**marketReaction 只写')).toBeLessThan(system.indexOf('**覆盖率不足'))
  })

  it('places the session open rule in the trailing slot, after unmatched capability rules', () => {
    const sessionRule = '本次分析固定发生在盘口开盘时点，示例尾置规则。'
    const messages = buildAnalysisMessages({
      spec: { ...spec, systemRules: ['未匹配的领域规则一句。', sessionRule] },
      snapshot,
      language: 'zh-CN',
      vocabulary,
      callbacks
    })
    const system = String(messages[0]!.content)
    const lines = system.split('\n')
    expect(lines.at(-1)).toBe(sessionRule)
    expect(lines.indexOf(sessionRule)).toBeGreaterThan(lines.indexOf('未匹配的领域规则一句。'))
    expect(lines.filter(line => line === sessionRule)).toHaveLength(1)
  })

  it('has no domain words in the shared renderer; a reverse fixture with one is rejected', () => {
    const source = readFileSync(join(process.cwd(), 'platform/ai/analysis-run/prompt/buildPrompt.ts'), 'utf8')
    expect(domainWordViolations(source)).toEqual([])
    expect(domainWordViolations(`${source}\nconst bad = 'BTC'`)).toEqual(['BTC'])
  })
})

const DOMAIN_WORD_PATTERN = /BTC|ETH|持仓|费率|背离|政策|舆情|日历/gu

function domainWordViolations(source: string): string[] {
  return [...new Set(source.match(DOMAIN_WORD_PATTERN) ?? [])]
}
