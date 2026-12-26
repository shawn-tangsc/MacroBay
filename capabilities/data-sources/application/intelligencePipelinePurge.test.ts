import { describe, expect, it } from 'vitest'

import { createIntelligencePipeline } from '../index'
import type {
  PipelineAssessment,
  PipelineImpact,
  PipelineItem,
  PipelineSentimentSignal,
  PipelineSnapshot
} from '../contracts/intelligencePipelinePorts'
import type { IntelligenceItemRevision } from '../schema/intelligenceRecord'

const AT = '2026-12-25T00:00:00.000Z'

/**
 * 本用例只测 purgeDerivedForRawRecords 对内存快照的增删与持久化，不跑采集/判读/适配器。
 * 直接走 data-sources 自己的公开入口（不在 data-sources 里 import tools 或别的能力包，G11）；
 * 构造函数只读 bindings.productId，其余依赖在本用例里不会被调用。
 */
function createPurgeTestPipeline(deps: Readonly<{
  stateStorage: { read: () => Promise<PipelineSnapshot>; write: (next: PipelineSnapshot) => Promise<void> }
  snapshot?: PipelineSnapshot
}>) {
  return createIntelligencePipeline({
    bindings: { productId: 'test-product', judgement: {}, queuedJobsForNewItems: [] } as never,
    profileStore: {} as never,
    rawRecordStore: {} as never,
    snapshot: deps.snapshot ?? snapshot(),
    stateStorage: deps.stateStorage
  })
}

const item = (itemId: string, rawRecordId: string): PipelineItem => ({
  itemId,
  primaryRawRecordId: rawRecordId,
  canonicalDedupeKey: `key-${itemId}`,
  sourceId: 'x-bloggers',
  eventType: 'blogger-post',
  title: itemId,
  sourceCategory: 'social',
  sourceTrust: 'medium',
  detectedAt: AT,
  timelineStatus: 'new',
  normalizerVersion: 'v1'
})
const revision = (revisionId: string, itemId: string): IntelligenceItemRevision => ({
  revisionId, itemId, revisionKind: 'initial', detectedAt: AT, revisionVersion: '1'
})
const assessment = (itemId: string): PipelineAssessment => ({
  assessmentId: `assessment-${itemId}`, itemId, assessmentType: 'rule',
  alertDecision: 'timeline-only', engineVersion: 'v1', createdAt: AT
})
const impact = (itemId: string): PipelineImpact => ({
  impactId: `impact-${itemId}`, itemId, layer: 'asset', scopeType: 'symbol', scopeKey: 'BTC',
  direction: 'neutral', magnitude: 1, confidence: 0.5, horizon: 'intraday',
  reasoning: '', evidenceJson: '[]', ruleId: 'r', ruleVersion: '1', createdAt: AT
})
const signal = (itemId: string): PipelineSentimentSignal => ({
  signalId: `signal-${itemId}`, itemId, scopeType: 'symbol', scopeKey: 'BTC', horizon: '1h',
  sourceGroup: 'social', sentimentLabel: 'neutral', trustLevel: 'high', createdAt: AT
})

function snapshot(): PipelineSnapshot {
  return {
    items: [item('item-a', 'raw-1'), item('item-b', 'raw-2'), item('item-c', 'raw-3')],
    clusters: [],
    revisions: [revision('rev-a1', 'item-a'), revision('rev-a2', 'item-a'), revision('rev-b1', 'item-b'), revision('rev-c1', 'item-c')],
    assessments: [assessment('item-a'), assessment('item-b'), assessment('item-c')],
    sentimentSignals: [signal('item-a'), signal('item-b'), signal('item-c')],
    sentimentAggregates: [],
    metricEvents: [],
    impacts: [impact('item-a'), impact('item-b'), impact('item-c')],
    updatedAt: AT
  }
}

describe('intelligencePipeline.purgeDerivedForRawRecords（r55 博主帖 drop 清理）', () => {
  it('按 primaryRawRecordId 精确清 items 及 revisions/assessments/impacts/signals，只清命中项并持久化；幂等', async () => {
    const writes: PipelineSnapshot[] = []
    const pipeline = createPurgeTestPipeline({
      snapshot: snapshot(),
      stateStorage: { read: async () => snapshot(), write: async (next) => { writes.push(next) } }
    })
    const result = await pipeline.purgeDerivedForRawRecords(['raw-1', 'raw-2', 'raw-missing'])
    expect(result).toEqual({
      removedItemIds: ['item-a', 'item-b'],
      removedRevisions: 3,
      removedAssessments: 2,
      removedImpacts: 2,
      removedSignals: 2
    })
    expect(pipeline.listItems().map((entry) => entry.itemId)).toEqual(['item-c'])
    expect(pipeline.listRevisions().map((entry) => entry.revisionId)).toEqual(['rev-c1'])
    expect(pipeline.listAssessments().map((entry) => entry.itemId)).toEqual(['item-c'])
    expect(pipeline.listImpacts().map((entry) => entry.itemId)).toEqual(['item-c'])
    expect(writes).toHaveLength(1)
    expect(writes[0]!.items.map((entry) => entry.itemId)).toEqual(['item-c'])
    expect(writes[0]!.revisions.map((entry) => entry.revisionId)).toEqual(['rev-c1'])
    expect(writes[0]!.assessments.map((entry) => entry.itemId)).toEqual(['item-c'])
    expect(writes[0]!.impacts.map((entry) => entry.itemId)).toEqual(['item-c'])
    expect(writes[0]!.sentimentSignals.map((entry) => entry.itemId)).toEqual(['item-c'])

    const again = await pipeline.purgeDerivedForRawRecords(['raw-1', 'raw-2'])
    expect(again).toEqual({
      removedItemIds: [], removedRevisions: 0, removedAssessments: 0, removedImpacts: 0, removedSignals: 0
    })
    expect(writes).toHaveLength(1)
    expect(pipeline.listItems().map((entry) => entry.itemId)).toEqual(['item-c'])
  })

  it('持久化失败：回滚内存（含顺序），不留下半清状态', async () => {
    const pipeline = createPurgeTestPipeline({
      snapshot: snapshot(),
      stateStorage: { read: async () => snapshot(), write: async () => { throw new Error('disk-full') } }
    })
    await expect(pipeline.purgeDerivedForRawRecords(['raw-1'])).rejects.toThrow('disk-full')
    expect(pipeline.listItems().map((entry) => entry.itemId)).toEqual(['item-a', 'item-b', 'item-c'])
    expect(pipeline.listRevisions().map((entry) => entry.revisionId)).toEqual(['rev-a1', 'rev-a2', 'rev-b1', 'rev-c1'])
    expect(pipeline.listAssessments().map((entry) => entry.itemId)).toEqual(['item-a', 'item-b', 'item-c'])
    expect(pipeline.listImpacts().map((entry) => entry.itemId)).toEqual(['item-a', 'item-b', 'item-c'])
  })
})
