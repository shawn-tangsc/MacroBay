import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import type { SquareHotTopicsCapture } from '../../../contracts/squareHotTopics'
import { createSquareHotTopicsCollector, type PlatformPageRead } from './squareHotTopicsCollector'
import { createSquareHotTopicsStore, resolveSquareHotTopicsDisplay } from './squareHotTopicsStore'

const CAPTURE: SquareHotTopicsCapture = Object.freeze({
  capturedAt: '2026-12-06T05:00:00.000Z',
  sourcePage: 'https://www.binance.com/en/square/trends',
  items: [
    { rank: 1, topicTag: '#BTCBottom', topicUrl: 'https://www.binance.com/en/square/hashtag/BTCBottom', coinSymbol: 'BTC', coinChange: '-0.99%', discussingCount: 838 },
    // 第 2 行没有讨论数：读回来也必须是「没有这一项」，不是 0。
    { rank: 2, topicTag: '#AIStatement', topicUrl: 'https://www.binance.com/en/square/hashtag/AIStatement' }
  ]
})

const OLD_SCHEMA = `
  create table square_hot_topic (
    captured_at text not null,
    rank integer not null,
    topic_tag text not null,
    topic_url text not null,
    coin_symbol text,
    coin_change text,
    discussing_count integer,
    source_page text not null,
    primary key (captured_at, rank)
  );
`

const directories: string[] = []
afterEach(() => {
  for (const dir of directories) rmSync(dir, { recursive: true, force: true })
  directories.length = 0
})

function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mi-square-store-'))
  directories.push(dir)
  return join(dir, 'intelligence-square-hot-topics.sqlite')
}

describe('squareHotTopicsStore', () => {
  it('keeps only the latest capture and reads a missing count back as missing', () => {
    const store = createSquareHotTopicsStore(':memory:')
    expect(store.readLatest('2026-12-06T05:10:00.000Z')).toBeUndefined()

    store.replaceCapture(CAPTURE)
    const latest = store.readLatest('2026-12-06T05:10:00.000Z')
    expect(latest?.capture.capturedAt).toBe('2026-12-06T05:00:00.000Z')
    expect(latest?.capture.sourcePage).toBe('https://www.binance.com/en/square/trends')
    expect(latest?.stale).toBe(false)
    expect(latest?.capture.items[0]).toEqual(CAPTURE.items[0])
    expect(latest?.capture.items[1]!.discussingCount).toBeUndefined()

    // 再抓一次：整表只留最新一份，旧的一份不再出现。
    store.replaceCapture({ ...CAPTURE, capturedAt: '2026-12-06T05:30:00.000Z', items: [CAPTURE.items[0]!] })
    const next = store.readLatest('2026-12-06T05:35:00.000Z')
    expect(next?.capture.capturedAt).toBe('2026-12-06T05:30:00.000Z')
    expect(next?.capture.items).toHaveLength(1)
  })

  it('marks the last capture stale after three capture cycles, so it cannot pass for current', () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(CAPTURE)
    // 三个周期 = 90 分钟：正好 90 分钟内仍算可用，超过就过期。
    expect(store.readLatest('2026-12-06T06:29:59.999Z')?.stale).toBe(false)
    expect(store.readLatest('2026-12-06T06:30:00.001Z')?.stale).toBe(true)
    // 时刻读不出来时不猜：按过期处理。
    expect(store.readLatest('not-a-date')?.stale).toBe(true)
  })

  it('at 89 minutes the previous list is still usable, at 91 minutes it becomes an error state without numbers', () => {
    // 验收边界（Chief 2026-12-06）：89 分钟显示上一版并标「上一次成功」；91 分钟改错误态、不出数字。
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(CAPTURE)
    const at89 = resolveSquareHotTopicsDisplay(store.readLatest('2026-12-06T06:29:00.000Z'))
    expect(at89.state).toBe('ok')
    if (at89.state === 'ok') {
      expect(at89.capturedAt).toBe('2026-12-06T05:00:00.000Z')
      expect(at89.items).toHaveLength(2)
    }
    const at91 = resolveSquareHotTopicsDisplay(store.readLatest('2026-12-06T06:31:00.000Z'))
    // 过期时**不带 items**：界面拿不到数字，就不可能把两小时前的榜当今天用。
    expect(at91).toEqual({ state: 'expired', capturedAt: '2026-12-06T05:00:00.000Z' })
  })

  it('leaves the previous capture intact when a later run fails, because a failure never writes', () => {
    // 失败不调 `replaceCapture`（调用方的约定），这里钉的是「不写就没有破坏」：
    // 读回来仍是上一次成功的那一份，且带它自己的 capturedAt。
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(CAPTURE)
    const afterFailure = store.readLatest('2026-12-06T06:00:00.000Z')
    expect(afterFailure?.capture.capturedAt).toBe('2026-12-06T05:00:00.000Z')
    expect(afterFailure?.stale).toBe(false)
  })

  it('两次抓取写入生命周期：新话题 pending、老话题 seen_count/rank_prev、消失的不留', () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(CAPTURE)
    expect(store.listTopicStates().map((state) => [state.slug, state.seenCount, state.classifyState])).toEqual([
      ['BTCBottom', 1, 'pending'],
      ['AIStatement', 1, 'pending']
    ])

    // 第二轮：BTCBottom 从第 1 掉到第 2、讨论数翻倍；AIStatement 本轮消失。
    store.replaceCapture({
      ...CAPTURE,
      capturedAt: '2026-12-06T05:30:00.000Z',
      items: [{ ...CAPTURE.items[0]!, rank: 2, discussingCount: 1676 }]
    })
    const states = store.listTopicStates()
    expect(states).toHaveLength(1)
    expect(states[0]).toMatchObject({
      slug: 'BTCBottom',
      rank: 2,
      seenCount: 2,
      discussingFirst: 838,
      rankPrev: 1,
      discussingPrev: 838,
      classifyState: 'pending',
      reasonCode: 'reclassify:discussing-doubled'
    })
    expect(states[0]!.lastSeenAt).toBe('2026-12-06T05:30:00.000Z')
    expect(states[0]!.firstSeenAt).toBe('2026-12-06T05:00:00.000Z')
  })

  it('旧库（基础列）打开后自动补生命周期列：旧行新列 NULL、能读能写', () => {
    const file = tempFile()
    const raw = new DatabaseSync(file)
    raw.exec(OLD_SCHEMA)
    raw.prepare(`insert into square_hot_topic (
      captured_at, rank, topic_tag, topic_url, coin_symbol, coin_change, discussing_count, source_page
    ) values (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      '2026-12-06T05:00:00.000Z', 1, '#BTCBottom',
      'https://www.binance.com/en/square/hashtag/BTCBottom', 'BTC', '-0.99%', 838,
      'https://www.binance.com/en/square/trends'
    )
    raw.close()

    const store = createSquareHotTopicsStore(file)
    expect(store.readLatest('2026-12-06T05:10:00.000Z')?.capture.items[0]?.topicTag).toBe('#BTCBottom')
    expect(store.listTopicStates()[0]).toMatchObject({
      slug: 'BTCBottom',
      firstSeenAt: '2026-12-06T05:00:00.000Z',
      seenCount: 1,
      discussingFirst: 838,
      classifyState: 'pending',
      interpretedState: 'none'
    })

    // 旧行新列确实留 NULL，不是被写成 0/空串。
    const check = new DatabaseSync(file)
    const nulls = check.prepare('select first_seen_at, last_seen_at, seen_count, classify_state, interpreted_state from square_hot_topic').get() as
      Record<string, unknown>
    check.close()
    expect(nulls).toEqual({
      first_seen_at: null,
      last_seen_at: null,
      seen_count: null,
      classify_state: null,
      interpreted_state: null
    })

    // 迁移后写入照常（补列没有破坏插入）。
    store.replaceCapture(CAPTURE)
    expect(store.listTopicStates()).toHaveLength(2)
  })

  it('抓取失败那轮不写库：last_seen 不动、不把话题判成掉榜', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    const value = [
      { href: '/zh-CN/square/hashtag/BTCBottom', anchorText: '#BTCBottom', rowText: '#BTCBottom 838 人讨论中' },
      { href: '/zh-CN/square/hashtag/AIStatement', anchorText: '#AIStatement', rowText: '#AIStatement 50 人讨论中' }
    ]
    let attempt = 0
    const readPage: PlatformPageRead = async () => {
      attempt += 1
      if (attempt === 1) return { state: 'ok', html: '<html>Trends</html>', value }
      return { state: 'failed', reason: 'render-timeout', detail: 'load-timeout' }
    }
    const collect = createSquareHotTopicsCollector({
      readPage,
      now: () => '2026-12-06T05:30:00.000Z',
      wait: async () => undefined,
      publish: (capture) => store.replaceCapture(capture)
    }).collect

    await collect()
    const before = store.listTopicStates()
    expect(before.map((state) => state.slug)).toEqual(['BTCBottom', 'AIStatement'])
    await collect()
    const after = store.listTopicStates()
    // 失败轮不写：状态逐字段不变（last_seen 还是成功那轮）。
    expect(after).toEqual(before)
    expect(after.every((state) => state.lastSeenAt === '2026-12-06T05:30:00.000Z')).toBe(true)
  })
})
