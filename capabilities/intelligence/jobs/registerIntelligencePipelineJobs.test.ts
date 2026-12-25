import { describe, expect, it } from 'vitest'

import {
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_BLOGGER_GROWTH_JOB,
  INTELLIGENCE_BLOGGER_VALUE_JOB,
  INTELLIGENCE_DAILY_DIGEST_JOB,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
  INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
  INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB,
  SQUARE_HOT_TOPICS_JOB_ID
} from './jobIds'
import { intelligenceCapabilityManifest } from '../capability.manifest'
import { registerIntelligencePipelineJobs } from './registerIntelligencePipelineJobs'

/** 由其它装配点（非本 pipeline job 注册器）注册的 intelligence job。新增这类 job 时只改这一处。 */
const JOBS_REGISTERED_ELSEWHERE: ReadonlySet<string> = new Set([
  SQUARE_HOT_TOPICS_JOB_ID,
  INTELLIGENCE_DAILY_DIGEST_JOB,
  INTELLIGENCE_BLOGGER_VALUE_JOB,
  INTELLIGENCE_BLOGGER_GROWTH_JOB
])

type Handler = (payload: unknown, context: Readonly<{
  log: (entry: Readonly<{ level: string; message: string }>) => Promise<void>
}>) => Promise<void>

function fakeJobRuntime() {
  const handlers = new Map<string, Handler>()
  const enqueued: Array<{ handlerId: string; payload: unknown }> = []
  const jobRuntime = {
    registerHandler: (id: string, handler: Handler) => { handlers.set(id, handler) },
    enqueueDefinition: async (definition: { handlerId: string; payload: unknown }) => {
      enqueued.push({ handlerId: definition.handlerId, payload: definition.payload })
      return { id: 'run' }
    }
  }
  const context = { log: async () => undefined }
  return { handlers, enqueued, jobRuntime, context }
}

describe('intelligence pipeline job handlers', () => {
  it('registers every intelligence manifest job owned by this pipeline module (excluding jobs registered elsewhere)', () => {
    const { handlers, jobRuntime } = fakeJobRuntime()
    registerIntelligencePipelineJobs(jobRuntime as never, {
      pipeline: { assessChangedItems: async () => ({ assessmentCount: 0, failedCount: 0 }), refreshSentimentAggregates: async () => ({ aggregateCount: 0 }) },
      getNewsSentiment: () => undefined
    })
    // 从能力 manifest 的 jobs 声明推导，而不是写死条数：新 job 进 manifest 后，若未注册到这里就会红；
    // 归其它装配点注册的（Square 热点榜 / 每日摘要 / 博主帖价值 / 博主帖高增速）集中排除在外。
    const expected = (intelligenceCapabilityManifest.jobs ?? [])
      .map((job) => job.id)
      .filter((id) => !JOBS_REGISTERED_ELSEWHERE.has(id))
      .sort()
    expect([...handlers.keys()].sort()).toEqual(expected)
    expect(handlers.has(INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB)).toBe(true)
  })

  it('the sweeper handler calls the late-bound sweepDispatches once and logs its result', async () => {
    const { handlers, jobRuntime, context } = fakeJobRuntime()
    const calls: unknown[] = []
    registerIntelligencePipelineJobs(jobRuntime as never, {
      pipeline: { assessChangedItems: async () => ({ assessmentCount: 0, failedCount: 0 }), refreshSentimentAggregates: async () => ({ aggregateCount: 0 }) },
      getNewsSentiment: () => ({
        enrichItems: async () => ({ processed: 0, available: 0, tooShort: 0, failed: 0, skipped: 0 }),
        scoreItems: async () => ({ processed: 0, model: 0, rules: 0, skipped: 0, unjudged: 0 }),
        sweepDispatches: async () => { calls.push('swept'); return { considered: 1, succeeded: 1, retried: 0, terminal: 0, waiting: 0 } }
      })
    })
    await handlers.get(INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB)!({}, context)
    expect(calls).toEqual(['swept'])
  })

  it('enrich chains into the score job and score runs enrich then score', async () => {
    const { handlers, enqueued, jobRuntime, context } = fakeJobRuntime()
    const calls: string[] = []
    let available = true
    registerIntelligencePipelineJobs(jobRuntime as never, {
      pipeline: { assessChangedItems: async () => ({ assessmentCount: 0, failedCount: 0 }), refreshSentimentAggregates: async () => ({ aggregateCount: 0 }) },
      getNewsSentiment: () => available ? {
        enrichItems: async (input) => {
          calls.push(`enrich:${JSON.stringify(input)}`)
          return { processed: 1, available: 1, tooShort: 0, failed: 0, skipped: 0 }
        },
        scoreItems: async (input) => {
          calls.push(`score:${JSON.stringify(input)}`)
          return { processed: 1, model: 1, rules: 0, skipped: 0, unjudged: 0 }
        }
      } : undefined
    })
    await handlers.get(INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB)!({ itemIds: ['i1'] }, context)
    expect(enqueued).toHaveLength(1)
    expect(enqueued[0]).toMatchObject({
      handlerId: INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
      payload: { newItemIds: ['i1'] }
    })
    await handlers.get(INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB)!({ rebuild: true }, context)
    expect(calls).toEqual([
      'enrich:{"itemIds":["i1"]}',
      'score:{"limit":500,"rebuild":true}'
    ])
    available = false
    calls.length = 0
    await handlers.get(INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB)!({ itemIds: ['i2'] }, context)
    expect(calls).toEqual([])
  })

  it('assess and aggregate jobs call the self pipeline with the payload', async () => {
    const { handlers, jobRuntime, context } = fakeJobRuntime()
    const assess: unknown[] = []
    const aggregates: unknown[] = []
    registerIntelligencePipelineJobs(jobRuntime as never, {
      pipeline: {
        assessChangedItems: async (input) => { assess.push(input); return { assessmentCount: 0, failedCount: 0 } },
        refreshSentimentAggregates: async (input) => { aggregates.push(input); return { aggregateCount: 0 } }
      },
      getNewsSentiment: () => undefined
    })
    await handlers.get(INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB)!({ itemIds: ['a'] }, context)
    await handlers.get(INTELLIGENCE_REEVALUATE_CLUSTERS_JOB)!({ itemIds: ['b'], clusterId: 'c' }, context)
    await handlers.get(INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB)!({ scopeKey: 'global', horizon: '1h' }, context)
    await handlers.get(INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB)!({ scopeKey: 'btc', horizon: '4h' }, context)
    expect(assess).toEqual([{ itemIds: ['a'] }, { itemIds: ['b'] }])
    expect(aggregates).toEqual([{ scopeKey: 'global', horizon: '1h' }, { scopeKey: 'btc', horizon: '4h' }])
  })
})
