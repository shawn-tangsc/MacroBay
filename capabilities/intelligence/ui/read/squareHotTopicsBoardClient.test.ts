import { afterEach, describe, expect, it } from 'vitest'

import { INTELLIGENCE_IPC_CHANNELS } from '../../contracts/intelligenceIpcMethods'
import { createSquareHotTopicsBoardClient, squareHotTopicsBoardClient } from './squareHotTopicsBoardClient'

const OK_BOARD = {
  state: 'ok' as const,
  capturedAt: '2026-12-23T01:00:00.000Z',
  sourcePage: 'https://www.binance.com/en/square/trends',
  rows: [{ rank: 1, topicTag: '#BTC', topicUrl: 'https://www.binance.com/en/square/hashtag/BTC' }]
}

describe('squareHotTopicsBoardClient', () => {
  const originalWindow = (globalThis as { window?: unknown }).window
  afterEach(() => {
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window
    else (globalThis as { window?: unknown }).window = originalWindow
  })

  it('calls the dedicated channel and returns the board view as-is', async () => {
    const seen: string[] = []
    const client = createSquareHotTopicsBoardClient(async (method) => {
      seen.push(method)
      return OK_BOARD
    })
    await expect(client.getBoard()).resolves.toEqual(OK_BOARD)
    expect(seen).toEqual([INTELLIGENCE_IPC_CHANNELS.getSquareHotTopicsBoard])
  })

  it('passes expired with rows and not-captured through unchanged', async () => {
    const expired = { ...OK_BOARD, state: 'expired' as const }
    await expect(createSquareHotTopicsBoardClient(async () => expired).getBoard()).resolves.toEqual(expired)
    await expect(createSquareHotTopicsBoardClient(async () => ({ state: 'not-captured' })).getBoard())
      .resolves.toEqual({ state: 'not-captured' })
  })

  it('keeps a read failure as a rejection, never as not-captured', async () => {
    const client = createSquareHotTopicsBoardClient(async () => {
      throw new Error('ipc-failed')
    })
    await expect(client.getBoard()).rejects.toThrow('ipc-failed')
  })

  it('rejects a malformed response instead of handing it to the page as a board', async () => {
    await expect(createSquareHotTopicsBoardClient(async () => ({ state: 'ok' })).getBoard())
      .rejects.toThrow('malformed')
    await expect(createSquareHotTopicsBoardClient(async () => null).getBoard())
      .rejects.toThrow('malformed')
  })

  it('reports a missing bridge as a failure through the default client', async () => {
    delete (globalThis as { window?: unknown }).window
    await expect(squareHotTopicsBoardClient.getBoard())
      .rejects.toThrow(/unavailable/)
  })
})
