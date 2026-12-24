import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import { squareHotTopicSlug } from '../square-hot-topics/squareHotTopicsLifecycle'
import { createSquareHotTopicsStore, type SquareHotTopicsLatest } from '../square-hot-topics/squareHotTopicsStore'
import { buildSquareHotTopicsBoard } from './squareHotTopicsRuntime'

const CAPTURED_AT = '2026-12-23T01:00:00.000Z'
const SOURCE_PAGE = 'https://www.binance.com/en/square/trends'
const CAPTURE: SquareHotTopicsCapture = Object.freeze({
  capturedAt: CAPTURED_AT,
  sourcePage: SOURCE_PAGE,
  items: [
    { rank: 1, topicTag: '#BTCBottom', topicUrl: 'https://www.binance.com/en/square/hashtag/BTCBottom', coinSymbol: 'BTC', coinChange: '-0.99%', discussingCount: 838 },
    // 第 2 行页面没给讨论数/币种：读出来必须是缺席，不是 0 也不是别人的值。
    { rank: 2, topicTag: '#AIStatement', topicUrl: 'https://www.binance.com/en/square/hashtag/AIStatement' }
  ]
})

function populatedStore() {
  const store = createSquareHotTopicsStore(':memory:')
  store.replaceCapture(CAPTURE)
  const btcSlug = squareHotTopicSlug(CAPTURE.items[0]!.topicUrl)!
  store.applyTopicClassification({
    slug: btcSlug,
    classification: { coin: 'BTC', eventKind: '市场结构', importance: 4, why: '理由' },
    interpretedState: 'pending'
  })
  store.applyPatrolResult({
    slug: btcSlug,
    interpretation: '解读正文',
    postWorthy: true,
    postReason: '值得发帖',
    deepReadAt: '2026-12-23T01:05:00.000Z'
  })
  return store
}

describe('squareHotTopicsRuntime readBoard（热点当前榜只读）', () => {
  it('returns ok with rows, merging coin/change from the capture into topic states', () => {
    const board = buildSquareHotTopicsBoard(populatedStore(), '2026-12-23T01:10:00.000Z')
    expect(board).toEqual({
      state: 'ok',
      capturedAt: CAPTURED_AT,
      sourcePage: SOURCE_PAGE,
      rows: [
        {
          rank: 1,
          topicTag: '#BTCBottom',
          topicUrl: 'https://www.binance.com/en/square/hashtag/BTCBottom',
          discussingCount: 838,
          coinSymbol: 'BTC',
          coinChange: '-0.99%',
          importance: 4,
          eventKind: '市场结构',
          interpretation: '解读正文',
          postWorthy: true
        },
        {
          rank: 2,
          topicTag: '#AIStatement',
          topicUrl: 'https://www.binance.com/en/square/hashtag/AIStatement'
        }
      ]
    })
  })

  it('keeps the rows and capturedAt when the capture is expired (old board still shown)', () => {
    const store = populatedStore()
    // 三个抓取周期（90 分钟）之后就是过期，但旧榜仍随视图返回。
    const board = buildSquareHotTopicsBoard(store, '2026-12-23T02:31:00.000Z')
    expect(board.state).toBe('expired')
    if (board.state !== 'expired') throw new Error('unreachable')
    expect(board.capturedAt).toBe(CAPTURED_AT)
    expect(board.sourcePage).toBe(SOURCE_PAGE)
    expect(board.rows).toHaveLength(2)
    expect(board.rows[0]?.coinSymbol).toBe('BTC')
    expect(board.rows[0]?.interpretation).toBe('解读正文')
  })

  it('returns not-captured only when no capture was ever stored', () => {
    const store = createSquareHotTopicsStore(':memory:')
    expect(buildSquareHotTopicsBoard(store, '2026-12-23T01:10:00.000Z')).toEqual({ state: 'not-captured' })
  })

  it('lets read failures throw instead of misreporting them as not-captured', () => {
    const failing = {
      readLatest: (): SquareHotTopicsLatest | undefined => {
        throw new Error('sqlite-read-failed')
      },
      listTopicStates: () => []
    }
    expect(() => buildSquareHotTopicsBoard(failing, '2026-12-23T01:10:00.000Z')).toThrow('sqlite-read-failed')
  })
})

describe('热点分析执行者（用户 2026-12-24：热点归青尾，不用都是申猴）', () => {
  const runtimeSource = readFileSync(
    join(process.cwd(), 'capabilities/intelligence/application/squareHotTopicsRuntime.ts'),
    'utf8'
  )
  const processingSource = readFileSync(
    join(process.cwd(), 'capabilities/intelligence/square-hot-topics/squareHotTopicsProcessing.ts'),
    'utf8'
  )

  it('resolves the hotspot author runtime to 青尾（zodiac-monkey-fetch），不是申猴', () => {
    expect(runtimeSource).toContain('resolveAnalysisAuthorRuntime(INTELLIGENCE_MONKEY_FETCH_AGENT_ID)')
    expect(runtimeSource).not.toContain('resolveAnalysisAuthorRuntime(INTELLIGENCE_MONKEY_AGENT_ID)')
  })

  it('classification no longer asks the local model; every question goes to the agent port', () => {
    expect(processingSource).not.toContain('questionModel')
    expect(processingSource).not.toContain('input.askLocal')
  })
})
