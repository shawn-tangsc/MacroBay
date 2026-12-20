import { describe, expect, it } from 'vitest'

import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import { marketAnalysisLatestAttemptFields } from '@platform/ai/analysis-run/read/marketAnalysisLatestAttemptFields'
import { latestAttemptView as platformLatestAttemptView } from '@platform/ai/analysis-run/run/latestAttemptView'
import { analysisRunDisplayStatusOf } from '@platform/ai/analysis-run/run/runFailureDisplay'

const latestAttemptView = (run: Parameters<typeof platformLatestAttemptView>[0], count: number) =>
  platformLatestAttemptView(run, count, {
    errorCodes: MARKET_ANALYSIS_ERROR_CODES,
    displayStatusOf: analysisRunDisplayStatusOf
  })

/**
 * 「最近一次尝试」读口：服务端投影的键集必须与客户端认的键集**集合相等**。
 *
 * 这一路漏一个键的后果比其他读口更隐蔽：客户端精确键集校验会把它判成不合形状，`getLatestAttempt`
 * **静默返回 null**——卡片不出现、不报错、也没有任何红。所以两边都不许手抄第二份。
 */
const run = { id: 'mi-ar-1', status: 'failed' as const, failureCode: 'analysis-provider-error', queuedAt: '2026-11-30T07:00:00.000Z' }

describe('latest attempt view', () => {
  it('keeps the server projection and the client key set equal, in both directions', () => {
    const projected = latestAttemptView(run, 3)
    expect(Object.keys(projected).sort()).toEqual([...marketAnalysisLatestAttemptFields].sort())
  })

  it('normalises an unknown failure code instead of printing it', () => {
    // 行为不变：未知码归一到已知闭集里的「供应商错误」，读者不会看到裸码。
    const projected = latestAttemptView({ ...run, failureCode: 'some-new-code' }, 0)
    expect(projected.failureCode).toBe(MARKET_ANALYSIS_ERROR_CODES.providerError)
    expect(latestAttemptView({ ...run, failureCode: null }, 0).failureCode).toBeNull()
  })

  it('历史 failed 行按原因码归类：过时效读成 stale、合法低分读成 skipped（2026-12-20）', () => {
    expect(latestAttemptView({
      ...run, status: 'failed', failureCode: 'analysis-event-stale',
      failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
    }, 0).status).toBe('stale')
    expect(latestAttemptView({
      ...run, status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score=0'
    }, 0).status).toBe('skipped')
    // 再问仍缺的 score-missing 仍是真失败。
    expect(latestAttemptView({
      ...run, status: 'failed', failureCode: 'analysis-news-score-below-threshold', failureDetailCode: 'score-missing:s1'
    }, 0).status).toBe('failed')
  })
})
