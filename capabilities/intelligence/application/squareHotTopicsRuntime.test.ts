import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import { squareHotTopicSlug } from '../square-hot-topics/squareHotTopicsLifecycle'
import { createSquareHotTopicsStore, type SquareHotTopicsLatest } from '../square-hot-topics/squareHotTopicsStore'
import {
  buildSquareHotTopicsBoard,
  collectSquareHotTopicsAndNotify,
  runSquareHotTopicsClassificationWithNotice
} from './squareHotTopicsRuntime'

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
    classification: { coin: 'BTC', eventKind: '市场结构', importance: 4, why: '理由', marketInfo: true },
    interpretedState: 'pending'
  })
  store.applyTopicClassification({
    slug: squareHotTopicSlug(CAPTURE.items[1]!.topicUrl)!,
    classification: { marketInfo: true },
    interpretedState: 'none'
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
          postWorthy: true,
          persistedDays: 0
        },
        {
          rank: 2,
          topicTag: '#AIStatement',
          topicUrl: 'https://www.binance.com/en/square/hashtag/AIStatement',
          persistedDays: 0
        }
      ]
    })
  })

  it('persistedDays: prefers earlier ledger first_captured_at, falls back to first_seen_at, floors 24h', () => {
    const store = createSquareHotTopicsStore(':memory:')
    const btcUrl = CAPTURE.items[0]!.topicUrl
    const btcSlug = squareHotTopicSlug(btcUrl)!
    store.insertNewTopics({
      capturedAt: '2026-12-20T00:30:00.000Z',
      items: [{ slug: btcSlug, topicTag: '#BTCBottom', topicUrl: btcUrl, rank: 1, discussingCount: 838 }]
    })
    store.replaceCapture(CAPTURE)
    for (const item of CAPTURE.items) {
      store.applyTopicClassification({
        slug: squareHotTopicSlug(item.topicUrl)!,
        classification: { marketInfo: true },
        interpretedState: 'none'
      })
    }
    const early = buildSquareHotTopicsBoard(store, '2026-12-23T02:00:00.000Z')
    if (early.state === 'not-captured') throw new Error('expected board')
    // BTC 账本早于本轮 first_seen（12-20 → 12-23 = 3d 1.5h → 3）；AI 无账本行，按 first_seen（1h → 0）。
    expect(early.rows.find((row) => row.topicTag === '#BTCBottom')?.persistedDays).toBe(3)
    expect(early.rows.find((row) => row.topicTag === '#AIStatement')?.persistedDays).toBe(0)
    const nextDay = buildSquareHotTopicsBoard(store, '2026-12-24T02:00:00.000Z')
    if (nextDay.state === 'not-captured') throw new Error('expected board')
    // 次日：BTC 4 天（4d 1.5h），AI 25h → 1 天。
    expect(nextDay.rows.find((row) => row.topicTag === '#BTCBottom')?.persistedDays).toBe(4)
    expect(nextDay.rows.find((row) => row.topicTag === '#AIStatement')?.persistedDays).toBe(1)
  })

  it('persistedDays: bad ledger time falls back to first_seen_at; both unparseable omit the field', () => {
    const state = {
      slug: 'A', topicTag: '#A', topicUrl: 'https://www.binance.com/en/square/hashtag/A', rank: 1,
      firstSeenAt: '2026-12-23T01:00:00.000Z', lastSeenAt: '2026-12-23T01:00:00.000Z', seenCount: 1,
      classifyState: 'classified' as const, interpretedState: 'none' as const,
      classificationJson: JSON.stringify({ marketInfo: true })
    }
    const readWith = (firstSeenAt: string, ledgerFirst: string | undefined) => buildSquareHotTopicsBoard({
      readLatest: () => ({ capture: { capturedAt: CAPTURED_AT, sourcePage: SOURCE_PAGE, items: [] }, stale: false }),
      listTopicStates: () => [{ ...state, firstSeenAt }],
      listNewTopics: () => ledgerFirst === undefined
        ? []
        : [{ slug: 'A', topicTag: '#A', topicUrl: state.topicUrl, rank: 1, firstCapturedAt: ledgerFirst }]
    }, '2026-12-23T02:00:00.000Z')
    const fallback = readWith('2026-12-23T01:00:00.000Z', 'not-a-time')
    if (fallback.state === 'not-captured') throw new Error('expected board')
    expect(fallback.rows[0]?.persistedDays).toBe(0)
    const broken = readWith('not-a-time', 'also-bad')
    if (broken.state === 'not-captured') throw new Error('expected board')
    expect(broken.rows[0]).not.toHaveProperty('persistedDays')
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
      listTopicStates: () => [],
      listNewTopics: () => []
    }
    expect(() => buildSquareHotTopicsBoard(failing, '2026-12-23T01:10:00.000Z')).toThrow('sqlite-read-failed')
  })

  it('returns only marketInfo===true rows for the page/stage (preserving original ranks, unknown/false omitted)', () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture({
      capturedAt: CAPTURED_AT,
      sourcePage: SOURCE_PAGE,
      items: ['#A', '#B', '#C', '#D'].map((topicTag, index) => ({
        rank: index + 1,
        topicTag,
        topicUrl: `https://www.binance.com/zh-CN/square/hashtag/${topicTag.slice(1)}`,
        discussingCount: 100 + index
      }))
    })
    store.applyTopicClassification({ slug: 'A', classification: { marketInfo: true, importance: 4 }, interpretedState: 'none' })
    store.applyTopicClassification({ slug: 'B', classification: { marketInfo: false }, interpretedState: 'none' })
    // C 未判（没有 classificationJson）
    store.applyTopicClassification({ slug: 'D', classification: { marketInfo: true, importance: 3 }, interpretedState: 'none' })
    const board = buildSquareHotTopicsBoard(store, '2026-12-23T01:10:00.000Z')
    if (board.state === 'not-captured') throw new Error('expected board')
    expect(board.state).toBe('ok')
    expect(board.rows.map((row) => row.rank)).toEqual([1, 4])
    expect(board.rows.map((row) => row.topicTag)).toEqual(['#A', '#D'])
  })

  it('keeps state ok/expired and capturedAt even when every topic is filtered out', () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(CAPTURE)
    store.applyTopicClassification({ slug: squareHotTopicSlug(CAPTURE.items[0]!.topicUrl)!, classification: { marketInfo: false }, interpretedState: 'none' })
    const board = buildSquareHotTopicsBoard(store, '2026-12-23T01:10:00.000Z')
    expect(board).toMatchObject({ state: 'ok', capturedAt: CAPTURED_AT, rows: [] })
    expect(buildSquareHotTopicsBoard(store, '2026-12-23T05:10:00.000Z')).toMatchObject({ state: 'expired', capturedAt: CAPTURED_AT, rows: [] })
  })
})

describe('新话题采集成功/分类抛错时的通知路径', () => {
  it('calls the capture hook only on captured; hook errors never change the capture result', async () => {
    const captured = { state: 'captured' as const, itemCount: 2, capturedAt: CAPTURED_AT }
    const failed = { state: 'failed' as const, reason: 'render-timeout' as const, detail: 'wait-timeout' }
    const onCaptured = vi.fn(async () => {})
    await expect(collectSquareHotTopicsAndNotify(async () => captured, onCaptured)).resolves.toEqual(captured)
    expect(onCaptured).toHaveBeenCalledWith(CAPTURED_AT)
    const failedHook = vi.fn(async () => {})
    await expect(collectSquareHotTopicsAndNotify(async () => failed, failedHook)).resolves.toEqual(failed)
    expect(failedHook).not.toHaveBeenCalled()
    const logs: unknown[] = []
    const throwingHook = vi.fn(async () => { throw new Error('ledger-down') })
    await expect(collectSquareHotTopicsAndNotify(async () => captured, throwingHook, (level, message, fields) => logs.push([level, message, fields])))
      .resolves.toEqual(captured)
    expect((logs[0] as unknown[])[0]).toBe('warn')
    expect((logs[0] as unknown[])[1]).toBe('Square hot topics new-arrival failed')
  })

  it('runs the new-topic notification even when classification/interpretation throws', async () => {
    const notify = vi.fn(async () => {})
    await expect(runSquareHotTopicsClassificationWithNotice(async () => { throw new Error('classify-failed') }, notify))
      .rejects.toThrow('classify-failed')
    expect(notify).toHaveBeenCalledTimes(1)
    const ok = vi.fn(async () => 'processed')
    await expect(runSquareHotTopicsClassificationWithNotice(ok, notify)).resolves.toBe('processed')
    expect(notify).toHaveBeenCalledTimes(2)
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

  it('不再调用热点 lead 判定（用户 2026-12-25：辰龙只收舆情新闻 lead）；x-post 内部 lead 判定保留给每日摘要', () => {
    expect(runtimeSource).not.toContain('judgeHotTopicLeads')
    expect(runtimeSource).not.toContain("runHotTask('lead'")
    expect(runtimeSource).toContain('judgeBloggerPostLeads')
  })

})
