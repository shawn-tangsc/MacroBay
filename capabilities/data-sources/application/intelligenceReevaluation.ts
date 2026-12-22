import {
  INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
  INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB
} from '../contracts/jobIds'

export type IntelligenceReevaluationTrigger =
  | 'watchlist'
  | 'portfolio'
  | 'risk-profile'
  | 'cluster-membership'

export type IntelligenceReevaluationPlan = {
  jobs: Array<{
    jobId: string
    payload: Record<string, unknown>
  }>
}

const MAX_BOUNDED_JOBS = 10

export function planIntelligenceReevaluation(input: {
  trigger: IntelligenceReevaluationTrigger
  changedSymbols?: string[]
  changedScopeKeys?: string[]
  clusterIds?: string[]
  itemIds?: string[]
}): IntelligenceReevaluationPlan {
  switch (input.trigger) {
    case 'watchlist':
      return {
        jobs: (input.changedSymbols ?? [])
          .slice(0, MAX_BOUNDED_JOBS)
          .map((scopeKey) => ({
            jobId: INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
            payload: { scopeType: 'watchlist', scopeKey }
          }))
      }
    case 'portfolio':
      return {
        jobs: (input.changedSymbols ?? [])
          .slice(0, MAX_BOUNDED_JOBS)
          .map((scopeKey) => ({
            jobId: INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
            payload: { scopeType: 'active-position', scopeKey }
          }))
      }
    case 'risk-profile':
      return {
        jobs: [
          {
            jobId: INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB,
            payload: { scopeType: 'market-wide', scopeKey: 'global' }
          }
        ]
      }
    case 'cluster-membership':
      return {
        jobs: (input.clusterIds ?? []).slice(0, MAX_BOUNDED_JOBS).map((clusterId) => ({
          jobId: INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
          payload: {
            clusterId,
            itemIds: input.itemIds ?? []
          }
        }))
      }
    default:
      return { jobs: [] }
  }
}
