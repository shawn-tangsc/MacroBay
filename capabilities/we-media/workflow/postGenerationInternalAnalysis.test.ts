import { describe, expect, it } from 'vitest'

import type { PostGenerationSeedCandidate } from '@platform/ai/agent/capabilities/postGeneration'
import type { PostAnalysisEvidence } from '../contracts/postAnalysisEvidence'
import { seedCandidatesBlockOf, seedCandidatesPayloadOf } from './postGenerationSeeds'
import {
  INTERNAL_ANALYSIS_ORIGIN_JUDGEMENT_MESSAGE,
  VIEW_ORIGIN_JUDGEMENT_MESSAGE,
  viewOriginJudgementOf,
  type PostGenerationJudgement
} from './postGenerationJudgement'
import { originSetupOf, INTERNAL_ANALYSIS_MATERIAL_DELIVERABLE_TEXT } from './postGenerationOriginSteps'
import { postStepHandoffOf } from './postStepHandoff'
import { goalOf } from './postGenerationGoal'
import { frozenAnalysisEvidenceOfRequest } from './postGenerationFrozenEvidence'

const internalSeed = {
  candidateId: 'cand-internal-1',
  pool: 'view',
  role: 'primary',
  title: '辰龙利率观点',
  text: '实际利率 2.86%，对 BTC 偏空，管到下次 FOMC。',
  sourceKind: 'analysis',
  sourceRef: 'analysis-run:mi-ar-secret-1',
  sourceLabel: '辰龙 · 宏观研究所',
  providerLabel: '辰龙 · 宏观研究所',
  gateConclusion: {
    canWrite: 'writable',
    validityKind: 'until_next_release',
    validUntil: 90_000_000_000,
    reason: '可写',
    scoreTotal: 82
  }
} as unknown as PostGenerationSeedCandidate

const evidence: PostAnalysisEvidence = {
  sourceRef: 'analysis-run:mi-ar-secret-1',
  status: 'ok',
  reason: null,
  title: null,
  publishedAt: '2026-12-26T02:26:00.000Z',
  fetchedAt: '2026-12-26T03:00:00.000Z',
  content: '结论：实际利率 2.86%，对 BTC 偏空。\n已核事实：10 年期实际利率 2.86%',
  data: {
    snapshotHash: 'secret-snapshot-hash',
    facts: [{ factId: 'f1', value: '2.86%', observedAt: '2026-12-26T02:20:00.000Z', sourceLabel: 'Treasury' }],
    missingDomains: ['real-time-inflation'],
    caveats: ['部分读数缺失'],
    conclusion: { summary: '实际利率 2.86%，对 BTC 偏空' }
  }
}

const judgement: PostGenerationJudgement = {
  state: 'unavailable', source: 'candidate-view', itemId: '',
  message: INTERNAL_ANALYSIS_ORIGIN_JUDGEMENT_MESSAGE, text: ''
}

const material = {
  itemId: '', title: '辰龙利率观点', body: internalSeed.text,
  publishedAt: '', url: undefined
}

describe('§9.45 内部分析开单/交接/写作口径', () => {
  it('seed 文本只显 sourceLabel 与取证据提示，不露内部 runId/snapshotHash/候选 id；seed payload 不带冻结证据', () => {
    const block = seedCandidatesBlockOf([internalSeed]).join('\n')
    expect(block).toContain('辰龙 · 宏观研究所')
    expect(block).toContain('内部证据已冻结在素材单')
    expect(block).not.toContain('analysis-run:mi-ar-secret-1')
    expect(block).not.toContain('secret-snapshot-hash')
    expect(block).not.toContain('cand-internal-1')
    expect(block).not.toContain('@handle')
    expect(seedCandidatesPayloadOf([internalSeed])).toEqual({ seedCandidates: [internalSeed] })
    expect(JSON.stringify(seedCandidatesPayloadOf([internalSeed]))).not.toContain('frozenAnalysisEvidence')
  })

  it('观点主内容判读：内部分析走署名+来源分析条目、无 @handle/外链；X 博主帖旧规则不变', () => {
    expect(INTERNAL_ANALYSIS_ORIGIN_JUDGEMENT_MESSAGE).toContain('来源分析条目')
    expect(INTERNAL_ANALYSIS_ORIGIN_JUDGEMENT_MESSAGE).toContain('不新造 @handle/外链')
    expect(INTERNAL_ANALYSIS_ORIGIN_JUDGEMENT_MESSAGE).toContain('判断式短文')
    expect(INTERNAL_ANALYSIS_ORIGIN_JUDGEMENT_MESSAGE).not.toContain('引用须带 @handle 与原帖链接')
    const internal = viewOriginJudgementOf({ internalAnalysis: true, sourceLabel: '辰龙 · 宏观研究所' })
    expect(internal.message).toContain('来源分析条目')
    expect(internal.message).toContain('辰龙 · 宏观研究所')
    const old = viewOriginJudgementOf()
    expect(old.message).toBe(VIEW_ORIGIN_JUDGEMENT_MESSAGE)
    expect(old.message).toContain('@handle 与原帖链接')
  })

  it('开单来源设置：内部主内容识别、内部判读与素材单不取数交付说明', () => {
    const request = {
      title: '辰龙利率观点', body: material.body, originPool: 'view' as const,
      seedCandidates: [internalSeed],
      frozenAnalysisEvidence: [evidence]
    }
    const setup = originSetupOf(request, '/tmp/unused', material)
    expect(setup.internalAnalysisOrigin).toBe(true)
    expect(setup.judgement.source).toBe('candidate-view')
    expect(setup.judgement.message).toContain('内部分析观点')
    expect(setup.materialDeliverable).toBe(INTERNAL_ANALYSIS_MATERIAL_DELIVERABLE_TEXT)
    expect(setup.materialDeliverable).toContain('不取数、不上网、不重搜')
    expect(setup.materialDeliverable).toContain('analysis-evidence')
    const frozen = frozenAnalysisEvidenceOfRequest(request)
    expect(frozen).toEqual([evidence])
    const goal = goalOf(material, { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' }, setup.judgement, undefined, '2026-12-26T03:00:00.000Z', request.seedCandidates, 'view')
    expect(goal).toContain('素材单不取数、不上网、不重搜')
    expect(goal).toContain('辰龙 · 宏观研究所')
    expect(goal).not.toContain('@handle 与原帖链接')
  })

  it('第 1 棒素材单交接带专属冻结证据（content/data 不截断）；后续棒不带、不泄漏到常驻 seed', () => {
    const context = {
      material, judgement, originPool: 'view' as const,
      seedCandidates: [internalSeed], frozenAnalysisEvidence: [evidence]
    }
    const run = { workKey: 'postgen:x', steps: [] } as never
    const step1 = postStepHandoffOf({ stepIndex: 1, run, context })
    const frozenSection = step1.sections.find((section) => section.key === 'frozenEvidence')
    expect(frozenSection?.text).toContain('analysis-run:mi-ar-secret-1')
    expect(frozenSection?.text).toContain('secret-snapshot-hash')
    expect(frozenSection?.text).toContain('实际利率 2.86%')
    expect(frozenSection?.text).toContain('fields.sourcePack')
    expect(frozenSection?.text).toContain('kind=`analysis-evidence`')
    const step0 = postStepHandoffOf({ stepIndex: 0, run, context })
    expect(step0.sections.some((section) => section.key === 'frozenEvidence')).toBe(false)
    expect(step0.text).not.toContain('secret-snapshot-hash')
    const step2 = postStepHandoffOf({ stepIndex: 2, run, context })
    expect(step2.sections.some((section) => section.key === 'frozenEvidence')).toBe(false)
    // 第 1 棒交接里证据只出现一次；seed 段不重复整份证据。
    expect(step1.sections.find((section) => section.key === 'seeds')?.text).not.toContain('secret-snapshot-hash')
  })

  it('内部分析主内容 failed 证据也照原样带 status/reason，不重试不编', () => {
    const failed: PostAnalysisEvidence = {
      sourceRef: 'analysis-run:mi-ar-secret-2', status: 'failed', reason: 'snapshot-hash-mismatch',
      title: null, publishedAt: null, fetchedAt: '2026-12-26T03:00:00.000Z', content: null, data: null
    }
    const context = {
      material, judgement, originPool: 'view' as const,
      seedCandidates: [internalSeed], frozenAnalysisEvidence: [failed]
    }
    const section = postStepHandoffOf({ stepIndex: 1, run: { workKey: 'x', steps: [] } as never, context })
      .sections.find((entry) => entry.key === 'frozenEvidence')
    expect(section?.text).toContain('status=failed')
    expect(section?.text).toContain('reason=snapshot-hash-mismatch')
    expect(section?.text).toContain('不重试')
  })
})
