import { isDefillamaStablecoinRetiredPath } from './sourceRetirementPolicy'
import {
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_REPLAY_WINDOW_JOB
} from '../contracts/jobIds'

/** 重放服务只需要采集管线的这几个读/写口；具体管线由调用方传入。 */
export type IntelligenceReplayPipeline = Readonly<{
  listRawRecordSummaries: () => readonly Readonly<{ sourceId: string; detectedAt: string; rawRecordId: string }>[]
  listItems: () => readonly Readonly<{ sourceId: string; itemId: string }>[]
  assessChangedItems: (input: Readonly<{ itemIds?: string[] }>) => Promise<Readonly<{ assessmentCount: number }>>
  refreshSentimentAggregates: (input: Readonly<{ scopeKey: string; horizon: '1h' }>) => Promise<unknown>
}>

export type IntelligenceReplaySummary = {
  sourceId: string
  queued: boolean
  queuedAt: string
  summary: string
  replayedCount?: number
}

export function createIntelligenceReplayService(deps: {
  pipeline: IntelligenceReplayPipeline
  enqueueJob?: (jobId: string, payload: Record<string, unknown>) => Promise<void>
  listRawRecords?: () => string[]
}) {
  return {
    async queueReplayWindow(input: { sourceId: string; from?: string; to?: string }): Promise<IntelligenceReplaySummary> {
      if (isDefillamaStablecoinRetiredPath(input.sourceId)) {
        return retiredReplaySummary(input.sourceId)
      }
      const rawRecordIds = filterRawRecords(deps, input)
      await deps.enqueueJob?.(INTELLIGENCE_REPLAY_WINDOW_JOB, {
        sourceId: input.sourceId,
        from: input.from,
        to: input.to,
        rawRecordIds
      })

      return {
        sourceId: input.sourceId,
        queued: true,
        queuedAt: new Date().toISOString(),
        summary: `Replay queued${input.from ? ` from ${input.from}` : ''}${input.to ? ` to ${input.to}` : ''}.`
      }
    },

    async replayWindow(input: { sourceId: string; from?: string; to?: string; rawRecordIds?: string[] }) {
      if (isDefillamaStablecoinRetiredPath(input.sourceId)) {
        return { replayedCount: 0, assessmentCount: 0, queuedJobs: [] }
      }
      const summaries = deps.pipeline
        .listRawRecordSummaries()
        .filter((record) => record.sourceId === input.sourceId && withinWindow(record.detectedAt, input.from, input.to))

      const itemIds = deps.pipeline
        .listItems()
        .filter((item) => item.sourceId === input.sourceId)
        .map((item) => item.itemId)

      const assessmentResult = await deps.pipeline.assessChangedItems({ itemIds })
      await deps.pipeline.refreshSentimentAggregates({ scopeKey: 'global', horizon: '1h' })

      return {
        replayedCount: summaries.length,
        assessmentCount: assessmentResult.assessmentCount,
        queuedJobs: [INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB]
      }
    }
  }
}

function retiredReplaySummary(sourceId: string): IntelligenceReplaySummary {
  return {
    sourceId,
    queued: false,
    queuedAt: new Date().toISOString(),
    summary: 'Replay is unavailable for this source.'
  }
}

function filterRawRecords(
  deps: { pipeline: IntelligenceReplayPipeline; listRawRecords?: () => string[] },
  input: { sourceId: string; from?: string; to?: string }
): string[] {
  if (deps.listRawRecords) return deps.listRawRecords()
  return deps.pipeline
    .listRawRecordSummaries()
    .filter((record) => record.sourceId === input.sourceId && withinWindow(record.detectedAt, input.from, input.to))
    .map((record) => record.rawRecordId)
}

function withinWindow(detectedAt: string, from?: string, to?: string): boolean {
  const detectedMs = new Date(detectedAt).getTime()
  if (from && detectedMs < new Date(from).getTime()) return false
  if (to && detectedMs > new Date(to).getTime()) return false
  return true
}

export type IntelligenceReplayService = ReturnType<typeof createIntelligenceReplayService>
