/**
 * 政策路径在分析快照里的 metric 键（C6 从 briefing 的 analysis 契约归到利率路径能力的领域）。
 * 简报与宏观研判都只读这一份，键名逐字不变。
 */
export const MARKET_ANALYSIS_POLICY_PATH_METRICS = Object.freeze({
  nextMeetingDate: 'policy-next-meeting-date',
  impliedProbability: 'policy-implied-probability',
  probabilityChange24h: 'policy-implied-probability-change-24h',
  expectationChange24h: 'policy-expectation-change-24h',
  targetRange: 'policy-target-range',
  sepMedianCurrentYear: 'policy-sep-median-current-year',
  sepMedianPath: 'policy-sep-median-path',
  lastDecisionVote: 'policy-last-decision-vote'
} as const)
