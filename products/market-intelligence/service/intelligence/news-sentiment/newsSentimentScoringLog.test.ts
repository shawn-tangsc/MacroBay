import { afterEach, describe, expect, it, vi } from 'vitest'

import { logNewsSentimentScoring, setNewsSentimentLogSink } from './newsSentimentScoringLog'

/**
 * 2026-12-09 事故复盘：这一层原来只写裸 `console.info`，而桌面端的 `logs/app.log` 只收平台
 * 日志口写出的行——于是「735 条受众标签全空」时，日志里连一行评分记录都查不到。
 * 这组用例钉住：有平台日志口就走它（否则等于没有日志），没有才退回 console。
 */
describe('评分链日志的落点', () => {
  afterEach(() => {
    setNewsSentimentLogSink(undefined)
    vi.restoreAllMocks()
  })

  it('没有日志口时退回 console.info，行里带 marker', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    logNewsSentimentScoring({ marker: 'mi.news-sentiment.scoring.item', itemId: 'item-a', audience: 'empty' })
    expect(info).toHaveBeenCalledTimes(1)
    expect(String(info.mock.calls[0]![0])).toContain('"audience":"empty"')
  })

  it('登记了平台日志口就走它：console 不再写，fields 原样带过去', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const sink = vi.fn()
    setNewsSentimentLogSink(sink)
    logNewsSentimentScoring({ marker: 'mi.news-sentiment.scoring.item', itemId: 'item-a', audience: 'answered:做ETH合约的短线交易者' })
    expect(info).not.toHaveBeenCalled()
    expect(sink).toHaveBeenCalledTimes(1)
    const [level, marker, fields] = sink.mock.calls[0]!
    expect(level).toBe('info')
    expect(marker).toBe('mi.news-sentiment.scoring.item')
    expect(fields).toMatchObject({ audience: 'answered:做ETH合约的短线交易者' })
  })

  it('失败类与截断走 warn，其余走 info（级别跟着 marker 走，不由调用方各写一份）', () => {
    const sink = vi.fn()
    setNewsSentimentLogSink(sink)
    logNewsSentimentScoring({ marker: 'mi.news-sentiment.scoring.failed', itemId: 'item-a' })
    logNewsSentimentScoring({ marker: 'mi.news-sentiment.scoring.truncated', itemId: 'item-a' })
    logNewsSentimentScoring({ marker: 'mi.news-sentiment.scoring' })
    expect(sink.mock.calls.map((call) => call[0])).toEqual(['warn', 'warn', 'info'])
  })
})
