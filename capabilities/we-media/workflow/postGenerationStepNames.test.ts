import { describe, expect, it } from 'vitest'

import { stepNameOf } from '@platform/ai/agent/capabilities/groupTask'

import { originSetupOf, postgenStepDeliverablesOf } from './postGenerationOriginSteps'
import { markerStepExistsIn, POSTGEN_STEP_MARKERS } from './postGenerationStepMarkers'

const material = {
  itemId: 'news-1', title: '素材标题', body: '素材正文', publishedAt: '2026-12-26T00:00:00.000Z'
}
const gatedSeed = {
  candidateId: 'cand-1', pool: 'material' as const, role: 'primary' as const,
  title: '素材标题', text: '素材正文',
  gateConclusion: { canWrite: 'writable' as const, validityKind: 'none' as const, reason: '可写', decidedAt: 1 }
}
const EXPECTED_STEPS = ['初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '标题', '终审'] as const

function specsOf(originPool: 'material' | 'view', gated: boolean): readonly Readonly<{ deliverable: string }>[] {
  const setup = originSetupOf(
    { originPool, ...(gated ? { seedCandidates: [gatedSeed] } : {}) } as never,
    '/tmp/never-read',
    material
  )
  expect(setup.gatedOrigin).toBe(gated)
  return postgenStepDeliverablesOf({
    initialDeliverable: setup.initialDeliverable,
    topicDeliverable: setup.topicDeliverable,
    prepDeliverable: setup.prepDeliverable,
    writerSelfCheck: '；**按本条交接所附常驻核心的「生成前先看：什么能写、什么不能写」逐条自查**'
  }).map((deliverable) => ({ deliverable }))
}

describe('9 棒交付说明步名（P0：gated 第 0 棒必须叫初判）', () => {
  for (const originPool of ['material', 'view'] as const) {
    for (const gated of [false, true]) {
      it(`${originPool} / gatedOrigin=${String(gated)}：workflow 9 步 stepNameOf 逐项等于标准 9 名，9 个标记都命中`, () => {
        const specs = specsOf(originPool, gated)
        expect(specs.map((spec) => stepNameOf(spec as never))).toEqual([...EXPECTED_STEPS])
        expect(POSTGEN_STEP_MARKERS).toHaveLength(9)
        for (const marker of POSTGEN_STEP_MARKERS) {
          expect(markerStepExistsIn(specs as never, marker), marker).toBe(true)
        }
        expect(markerStepExistsIn(specs as never, '【不存在】')).toBe(false)
      })
    }
  }

  it('gatedOrigin 第 0 棒说明以「初判：」开头，正文保留接初判与不重判说明', () => {
    const setup = originSetupOf(
      { originPool: 'view', seedCandidates: [gatedSeed] } as never,
      '/tmp/never-read',
      material
    )
    expect(setup.gatedOrigin).toBe(true)
    expect(setup.initialDeliverable.startsWith('初判：')).toBe(true)
    expect(setup.initialDeliverable).toContain('本单主素材已通过巳蛇初读')
    expect(setup.initialDeliverable).toContain('接初判')
    expect(setup.initialDeliverable).toContain('不再重判能不能写、时效与评分')
  })
})
