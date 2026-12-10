export type NewsSentimentPatrolRoundView = Readonly<{
  at: string
  change: Readonly<{ newTopics: readonly string[]; dropped: readonly string[]; surges: readonly string[] }>
  agentCalled: boolean
  interpretation?: string
  postWorthySnapshot: readonly Readonly<{
    slug: string
    topicTag: string
    reason?: string
    importance?: number
    marketImpact?: boolean
    rising?: boolean
  }>[]
  failureCode?: string
}>

export type NewsSentimentPatrolView = Readonly<{
  rounds: readonly NewsSentimentPatrolRoundView[]
  dailySummaries: readonly Readonly<{ slotKey: string; summary: string; createdAt: string }>[]
}>
