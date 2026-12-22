import { describe, expect, it } from 'vitest'

import { NEWS_SENTIMENT_STORAGE_REASONS, newsSentimentStorageReasonOfMessage } from '@capabilities/intelligence'

/**
 * 库打不开的三种原因（用户 2026-12-03「每次刚启动都是读取失败」）。
 *
 * 判据是**包含匹配**：IPC 会把错误包一层（`Error invoking remote method … Error: <code>`），
 * 精确相等永远不成立——这正是 2026-11-28 那次「错误码判不出来」的教训。
 */
describe('newsSentimentStorageReasonOfMessage', () => {
  it('names the newer-version case, because retrying can never fix it', () => {
    expect(newsSentimentStorageReasonOfMessage('news-sentiment-storage-version-newer:6')).toBe('version-newer')
    // 被 IPC 包一层之后仍然认得出。
    expect(newsSentimentStorageReasonOfMessage(
      'Error invoking remote method \'intelligence.getNewsSentiment\': Error: news-sentiment-storage-version-newer:6'
    )).toBe('version-newer')
  })

  it('names a quarantined corrupt file, which needs a rebuild rather than a retry', () => {
    expect(newsSentimentStorageReasonOfMessage('Error: news-sentiment-storage-corrupt')).toBe('corrupt-quarantined')
  })

  it('falls back to "unavailable" for anything else — the one case where retry is right', () => {
    expect(newsSentimentStorageReasonOfMessage('Error: news-sentiment-storage-unavailable')).toBe('unavailable')
    expect(newsSentimentStorageReasonOfMessage('SQLITE_BUSY: database is locked')).toBe('unavailable')
  })

  it('has exactly three reasons, so the interface cannot grow a fourth silently', () => {
    expect([...NEWS_SENTIMENT_STORAGE_REASONS]).toEqual(['version-newer', 'corrupt-quarantined', 'unavailable'])
  })
})
