import { describe, expect, it } from 'vitest'

import { createNewsSentimentClient } from './newsSentimentClient'

/**
 * 读不到时的**原因**要能到界面（用户 2026-12-03「每次刚启动都是读取失败」）。
 *
 * 以前 `call()` 把失败吞成 `undefined`，卡片只剩一句通用文案；版本比当前新那一类重试永远好不了，
 * 却和「打不开」长得一模一样。现在拒绝要变成带 `unavailableReason` 的不可用视图。
 */
const INPUT = { asOf: '2026-12-03T12:00:00.000Z', window: '24h' as const }

describe('newsSentimentClient 读不到时的原因', () => {
  it('turns a newer-version rejection into a view that says so', async () => {
    // IPC 会把错误包一层：按包含匹配，不按精确相等。
    const client = createNewsSentimentClient(async () => {
      throw new Error("Error invoking remote method 'intelligence.getNewsSentiment': Error: news-sentiment-storage-version-newer:6")
    })
    const view = await client.query(INPUT)
    expect(view.state).toBe('unavailable')
    expect(view.unavailableReason).toBe('version-newer')
    expect(view.items).toEqual([])
  })

  it('keeps a corrupt-quarantined rejection distinct from a plain failure', async () => {
    const client = createNewsSentimentClient(async () => {
      throw new Error('Error: news-sentiment-storage-corrupt')
    })
    expect((await client.query(INPUT)).unavailableReason).toBe('corrupt-quarantined')
  })

  it('falls back to "unavailable" when the reason is unknown, so the card can still offer a retry', async () => {
    const client = createNewsSentimentClient(async () => {
      throw new Error('boom')
    })
    const view = await client.query(INPUT)
    expect(view.state).toBe('unavailable')
    expect(view.unavailableReason).toBe('unavailable')
  })
})
