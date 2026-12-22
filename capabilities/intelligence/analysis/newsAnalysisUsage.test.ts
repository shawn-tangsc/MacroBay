import { describe, expect, it } from 'vitest'

import { newsAnalysisUsageSql, summarizeNewsAnalysisUsage } from './newsAnalysisUsage'

/**
 * 观察期用量统计（用户 2026-12-09：放开额度，看一天到底能用多少）。
 *
 * 钉三件：按 UTC 日汇总、失败也计一行、一次模型调用算一行（io 表一行＝一次调用）。
 * token 没有落库，这里**不算 token**——不编数。
 */
const run = (id: string, queuedAt: string, status: string, triggerKey = 'signal.news-sentiment.strong-story') => ({
  id, queuedAt, status, triggerKey, analysisKind: 'news' as const
})

describe('新闻线用量汇总', () => {
  it('counts runs per UTC day with failures included, and model calls from io rows', () => {
    const days = summarizeNewsAnalysisUsage({
      runs: [
        run('a', '2026-12-08T01:00:00.000Z', 'succeeded'),
        run('b', '2026-12-08T02:00:00.000Z', 'invalid-output'),
        run('c', '2026-12-08T03:00:00.000Z', 'queued'),
        run('d', '2026-12-09T00:10:00.000Z', 'succeeded', 'news.manual'),
        // 别的线的运行不该进这份统计。
        { id: 'x', queuedAt: '2026-12-08T04:00:00.000Z', status: 'succeeded', triggerKey: 'calendar.refresh', analysisKind: 'market' }
      ],
      ioRows: [
        { analysisRunId: 'a' }, { analysisRunId: 'a' }, { analysisRunId: 'b' }, { analysisRunId: 'x' }
      ]
    })
    expect(days).toEqual([
      { day: '2026-12-09', runs: 1, succeeded: 1, failed: 0, skipped: 0, inFlight: 0, modelCalls: 0, byTrigger: { 'news.manual': 1 } },
      { day: '2026-12-08', runs: 3, succeeded: 1, failed: 1, skipped: 0, inFlight: 1, modelCalls: 3, byTrigger: { 'signal.news-sentiment.strong-story': 3 } }
    ])
  })

  it('历史 failed + event-stale / 合法低分与 skipped 都不算失败（2026-12-20）', () => {
    const days = summarizeNewsAnalysisUsage({
      runs: [
        { ...run('a', '2026-12-19T01:00:00.000Z', 'failed'), failureCode: 'analysis-event-stale', failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）' },
        { ...run('b', '2026-12-19T02:00:00.000Z', 'failed'), failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=0' },
        { ...run('c', '2026-12-19T03:00:00.000Z', 'skipped'), failureCode: 'analysis-news-score-below-threshold' },
        { ...run('d', '2026-12-19T04:00:00.000Z', 'failed'), failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing:s1' }
      ],
      ioRows: []
    })
    expect(days).toEqual([{
      day: '2026-12-19', runs: 4, succeeded: 0, failed: 1, skipped: 3, inFlight: 0, modelCalls: 0,
      byTrigger: { 'signal.news-sentiment.strong-story': 4 }
    }])
  })

  it('exposes a runnable SQL with the same counting rules', () => {
    // SQL 与纯函数同一口径：一次运行一行、`mi_analysis_io` 一行＝一次调用、按 UTC 日。
    expect(newsAnalysisUsageSql).toContain("substr(r.queued_at, 1, 10) as day")
    expect(newsAnalysisUsageSql).toContain('count(*) as runs')
    expect(newsAnalysisUsageSql).toContain('from mi_analysis_io io')
    expect(newsAnalysisUsageSql).toContain('as model_calls')
    // 不编 token / 成本：库里没有这两列。
    expect(newsAnalysisUsageSql).not.toContain('token')
    expect(newsAnalysisUsageSql).not.toContain('cost')
  })
})
