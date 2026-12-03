import { afterEach, describe, expect, it, vi } from 'vitest'

import { reportNewsSentimentStorageFailure } from './intelligenceModuleNewsSentiment'

/** 装配处那条日志：码与 marker 都要在，否则「每次刚启动都读取失败」又变成查不到原因。 */
describe('reportNewsSentimentStorageFailure', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('logs the marker with the named reason, and returns it for the interface', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const reason = reportNewsSentimentStorageFailure(new Error('news-sentiment-storage-version-newer:6'))
    expect(reason).toBe('version-newer')
    const logged = JSON.parse(String(spy.mock.calls[0]![0])) as { marker: string; reason: string }
    expect(logged.marker).toBe('MI_NEWS_SENTIMENT_STORAGE_UNAVAILABLE')
    expect(logged.reason).toBe('version-newer')
  })
})
