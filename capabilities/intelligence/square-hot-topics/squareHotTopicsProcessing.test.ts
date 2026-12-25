import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import type { HotTopicProofRecord } from '../contracts/hotTopicProof'
import {
  processSquareHotTopicsBatch,
  type SquareHotTopicsAskPort
} from './squareHotTopicsProcessing'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'
import type { HotTopicDetailObject } from '../contracts/hotTopicDetail'

const BASE = 'https://www.binance.com/zh-CN/square/hashtag/'
const CAPTURE: SquareHotTopicsCapture = {
  capturedAt: '2026-12-09T02:00:00.000Z',
  sourcePage: 'https://www.binance.com/zh-CN/square/trends',
  items: [
    { rank: 1, topicTag: '#话题一', topicUrl: `${BASE}a`, discussingCount: 100 },
    { rank: 2, topicTag: '#话题二', topicUrl: `${BASE}b`, discussingCount: 50 },
    { rank: 3, topicTag: '#话题三', topicUrl: `${BASE}c`, discussingCount: 10 }
  ]
}

function storeWithCapture() {
  const store = createSquareHotTopicsStore(':memory:')
  store.replaceCapture(CAPTURE)
  return store
}

function topicOf(user: string): string {
  return /话题：(\S+)/.exec(user)?.[1] ?? ''
}

const detailObject = (overrides: Partial<HotTopicDetailObject> = {}): HotTopicDetailObject => ({
  classification: {
    coinOrSector: 'BTC', eventKind: 'policy', importance: 4,
    why: '这条值得看', audience: '交易员', marketImpact: true
  },
  interpretation: {
    what: '大家在争这件事', whyHot: '排名靠前、讨论数多', whenCold: '讨论数跌破一半'
  },
  ...overrides
})

type AskBehavior = Readonly<{
  marketInfoByTag?: Record<string, string>
  detailByTag?: Record<string, (call: number, user: string) => string | { ok: false; code: string }>
  repairByTag?: Record<string, (user: string) => string | { ok: false; code: string }>
  failInfoTags?: readonly string[]
  emptyInfoTags?: readonly string[]
}>

function makeAsk(behavior: AskBehavior = {}) {
  const calls: string[] = []
  const detailCalls = new Map<string, number>()
  const prompts: Array<{ tag: string; kind: 'info' | 'detail'; system: string; user: string }> = []
  const ask: SquareHotTopicsAskPort = async (messages) => {
    const system = messages.find((message) => message.role === 'system')!.content
    const user = messages.find((message) => message.role === 'user')!.content
    const tag = topicOf(user)
    if (system.includes('有没有市场信息')) {
      calls.push(`info:${tag}`)
      prompts.push({ tag, kind: 'info', system, user })
      if (behavior.failInfoTags?.includes(tag)) return { ok: false, code: 'model-not-ready' }
      if (behavior.emptyInfoTags?.includes(tag)) return { ok: true, text: '' }
      return { ok: true, text: behavior.marketInfoByTag?.[tag] ?? '有' }
    }
    if (system.includes('合并分类/解读对象') || system.includes('classification')) {
      const call = (detailCalls.get(tag) ?? 0) + 1
      detailCalls.set(tag, call)
      calls.push(`detail:${tag}#${call}`)
      prompts.push({ tag, kind: 'detail', system, user })
      const isRepair = user.includes('上次输出有以下结构/缺项问题')
      if (isRepair) {
        const repair = behavior.repairByTag?.[tag]
        if (repair !== undefined) return normalize(repair(user))
      }
      const custom = behavior.detailByTag?.[tag]
      if (custom !== undefined) return normalize(custom(call, user))
      if (isRepair) return normalize(JSON.stringify(detailObject()))
      return { ok: true, text: JSON.stringify(detailObject()) }
    }
    return { ok: true, text: '' }
  }
  return { ask, calls, prompts, detailCalls }
}

function normalize(value: string | { ok: false; code: string }) {
  return typeof value === 'string' ? { ok: true as const, text: value } : value
}

const NOW = () => '2026-12-09T02:01:00.000Z'

describe('热点合并对象：调用次数、结构、门槛与失败（#88 N42/N43）', () => {
  it('marketInfo=true 正常 2 次/话题（market-info + 合并 1 次）；false 只 1 次且不进 detail', async () => {
    const store = storeWithCapture()
    const { ask, calls, prompts } = makeAsk({ marketInfoByTag: { '#话题二': '无' } })
    const summary = await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW })
    expect(summary).toMatchObject({ pending: 3, classified: 3, failed: 0, partial: 0, interpreted: 2 })
    expect(calls.filter(call => call.startsWith('info:'))).toHaveLength(3)
    expect(calls.filter(call => call.startsWith('detail:'))).toHaveLength(2)
    expect(calls.filter(call => call.startsWith('#')).length).toBe(0)
    expect(prompts.filter(prompt => prompt.kind === 'detail' && prompt.tag === '#话题二')).toHaveLength(0)
    expect(calls.filter(call => call.startsWith('detail:#话题一'))).toEqual(['detail:#话题一#1'])
    expect(Object.keys(calls).length).toBeGreaterThan(0)
  })

  it('完整对象落库：coin/sector/eventKind/importance/why/audience/marketImpact + 三段（前置身份行）', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      detailByTag: {
        '#话题二': () => JSON.stringify(detailObject({
          classification: {
            coinOrSector: '稳定币板块', eventKind: 'etf-flow', importance: 4,
            why: '这条值得看', audience: '交易员', marketImpact: false
          }
        }))
      }
    })
    const summary = await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW })
    expect(summary.interpreted).toBe(3)
    const states = new Map(store.listTopicStates().map(state => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ classifyState: 'classified', importance: 4, eventKind: 'policy', interpretedState: 'done' })
    expect(states.get('b')).toMatchObject({ classifyState: 'classified', importance: 4, eventKind: 'etf-flow', interpretedState: 'done' })
    expect(states.get('b')?.interpretation).toBe([
      '#话题二 · https://www.binance.com/zh-CN/square/hashtag/b', '',
      '大家在争这件事', '', '排名靠前、讨论数多', '', '讨论数跌破一半'
    ].join('\n'))
    const classification = JSON.parse(states.get('b')?.classificationJson ?? '{}')
    expect(classification).toMatchObject({
      sector: '稳定币板块', eventKind: 'etf-flow', importance: 4,
      why: '这条值得看', audience: '交易员', marketImpact: false, marketInfo: true
    })
    expect(classification.coin).toBeUndefined()
    expect(classification.missing).toBeUndefined()
  })

  it('importance<3 / 缺失：不写解读、不失败；分类照落', async () => {
    const store = storeWithCapture()
    const { ask, calls, prompts } = makeAsk({
      detailByTag: {
        '#话题一': () => JSON.stringify(detailObject({ classification: { ...detailObject().classification, importance: 2 } })),
        '#话题二': () => JSON.stringify(detailObject({ classification: { ...detailObject().classification, importance: undefined } })),
        '#话题三': () => JSON.stringify(detailObject({ classification: { ...detailObject().classification, importance: 5 } }))
      }
    })
    const summary = await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW })
    expect(summary).toMatchObject({ classified: 3, interpreted: 1, partial: 1 })
    expect(calls.filter(call => call.startsWith('detail:'))).toHaveLength(3)
    const states = new Map(store.listTopicStates().map(state => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ importance: 2, interpretedState: 'none' })
    expect(states.get('a')?.interpretation).toBeUndefined()
    expect(states.get('b')?.importance).toBeUndefined()
    expect(states.get('b')).toMatchObject({ interpretedState: 'none' })
    expect(states.get('b')?.reasonCode).toBe('classify-missing:importance')
    expect(states.get('c')).toMatchObject({ importance: 5, interpretedState: 'done' })
    expect(prompts.filter(prompt => prompt.kind === 'detail' && prompt.tag === '#话题一')).toHaveLength(1)
  })

  it('soft 缺失：eventKind 非闭集/部分字段缺席 → 不修复、照落已有并记 classify-missing', async () => {
    const store = storeWithCapture()
    const { ask, calls, prompts } = makeAsk({
      detailByTag: {
        '#话题一': () => JSON.stringify({
          classification: {
            coinOrSector: '无', eventKind: 'made-up', importance: 4,
            why: '值得看', audience: '', marketImpact: null
          },
          interpretation: detailObject().interpretation
        })
      }
    })
    const summary = await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW })
    expect(summary).toMatchObject({ classified: 3, failed: 0, partial: 1 })
    expect(calls.filter(call => call.startsWith('detail:#话题一'))).toEqual(['detail:#话题一#1'])
    const a = store.listTopicStates().find(state => state.slug === 'a')!
    expect(a).toMatchObject({ importance: 4, interpretedState: 'done', reasonCode: 'classify-missing:event-kind,audience,market-impact' })
    expect(a.eventKind).toBeUndefined()
    expect(a.interpretation).toContain('大家在争这件事')
    expect(prompts.some(prompt => prompt.tag === '#话题一' && prompt.user.includes('上次输出有以下结构/缺项问题'))).toBe(false)
  })

  it('detail 结构坏 → 恰好 1 次修复；修好采用修复输出，总 3 次/话题', async () => {
    const store = storeWithCapture()
    const { ask, calls, prompts } = makeAsk({
      detailByTag: {
        '#话题一': () => 'not-json'
      },
      repairByTag: {
        '#话题一': (user) => {
          expect(user).toContain('json-invalid')
          return JSON.stringify(detailObject({
            classification: { ...detailObject().classification, importance: 5, why: '修复后的分类' },
            interpretation: { ...detailObject().interpretation, what: '修复后的解读' }
          }))
        }
      }
    })
    const log = vi.fn()
    const summary = await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW, log })
    expect(summary).toMatchObject({ classified: 3, failed: 0, interpreted: 3 })
    expect(calls.filter(call => call.startsWith('detail:#话题一'))).toEqual(['detail:#话题一#1', 'detail:#话题一#2'])
    const a = store.listTopicStates().find(state => state.slug === 'a')!
    expect(a).toMatchObject({ importance: 5, interpretedState: 'done' })
    expect(a.interpretation).toContain('修复后的解读')
    expect(JSON.parse(a.classificationJson ?? '{}').why).toBe('修复后的分类')
    expect(prompts.filter(prompt => prompt.tag === '#话题一' && prompt.kind === 'detail')).toHaveLength(2)
    expect(log).toHaveBeenCalledWith('info', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.detail', slug: 'a', calls: 2, repaired: true
    }))
  })

  it('修后仍硬坏：不落半成品、pending、classify-failed:shape-invalid、不回退旧链；最多 3 次/话题', async () => {
    const store = storeWithCapture()
    const { ask, calls, prompts } = makeAsk({
      detailByTag: {
        '#话题一': () => JSON.stringify({ classification: { importance: '4', why: 123 }, interpretation: detailObject().interpretation })
      },
      repairByTag: {
        '#话题一': () => JSON.stringify({ classification: { importance: '4', why: 123 }, interpretation: detailObject().interpretation })
      }
    })
    const summary = await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW })
    expect(summary).toMatchObject({ pending: 3, classified: 2, failed: 1, interpreted: 2 })
    expect(calls.filter(call => call.startsWith('detail:#话题一'))).toEqual(['detail:#话题一#1', 'detail:#话题一#2'])
    const a = store.listTopicStates().find(state => state.slug === 'a')!
    expect(a).toMatchObject({ classifyState: 'pending', reasonCode: 'classify-failed:shape-invalid' })
    expect(a.classificationJson).toBeUndefined()
    expect(a.interpretation).toBeUndefined()
    const repairUser = prompts.find(prompt => prompt.tag === '#话题一' && prompt.user.includes('上次输出有以下结构/缺项问题'))!.user
    expect(repairUser).toContain('importance-not-1-5-integer')
    expect(repairUser).toContain('why-not-string')
    // 不存在旧的多问调用。
    expect(calls.some(call => /what|why-hot|when-cold|coin:|event-kind|importance:/.test(call))).toBe(false)
  })

  it('detail 传输失败不修复；首次硬坏 + 修复传输失败也只到 2 次 detail、留 pending', async () => {
    const store = storeWithCapture()
    const transport = makeAsk({
      detailByTag: { '#话题一': () => ({ ok: false, code: 'model-timeout' }) }
    })
    const summary = await processSquareHotTopicsBatch({ store, askAgent: transport.ask, now: NOW })
    expect(summary.failed).toBe(1)
    expect(transport.calls.filter(call => call.startsWith('detail:#话题一'))).toEqual(['detail:#话题一#1'])
    const a = store.listTopicStates().find(state => state.slug === 'a')!
    expect(a).toMatchObject({ classifyState: 'pending', reasonCode: 'classify-failed:model-timeout' })

    const store2 = storeWithCapture()
    const repairTransport = makeAsk({
      detailByTag: { '#话题一': () => JSON.stringify({ classification: [] }) },
      repairByTag: { '#话题一': () => ({ ok: false, code: 'model-not-ready' }) }
    })
    const summary2 = await processSquareHotTopicsBatch({ store: store2, askAgent: repairTransport.ask, now: NOW })
    expect(summary2.failed).toBe(1)
    expect(repairTransport.calls.filter(call => call.startsWith('detail:#话题一'))).toEqual(['detail:#话题一#1', 'detail:#话题一#2'])
    const a2 = store2.listTopicStates().find(state => state.slug === 'a')!
    expect(a2).toMatchObject({ classifyState: 'pending', reasonCode: 'classify-failed:model-not-ready' })
    expect(a2.classificationJson).toBeUndefined()
  })

  it('首次分类合法但缺解读：修复成功采用修复输出；修复仍空/传输失败/硬坏时保留首次合法分类且解读 failed', async () => {
    const noInterpretation = { classification: detailObject().classification }
    for (const [name, repair] of [
      ['fixed', () => JSON.stringify(detailObject({ interpretation: { what: '修复解读', whyHot: '热度', whenCold: '凉了' } }))],
      ['still-empty', () => JSON.stringify({ classification: { ...detailObject().classification, why: '修复分类' } })],
      ['transport', () => ({ ok: false as const, code: 'model-timeout' })],
      ['hard-bad', () => 'not-json']
    ] as const) {
      const store = storeWithCapture()
      const { ask, calls } = makeAsk({
        detailByTag: { '#话题一': () => JSON.stringify(noInterpretation) },
        repairByTag: { '#话题一': repair }
      })
      const summary = await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW })
      expect(summary.interpreted, name).toBe(name === 'fixed' ? 3 : 2)
      expect(calls.filter(call => call.startsWith('detail:#话题一')).length, name).toBe(2)
      const a = store.listTopicStates().find(state => state.slug === 'a')!
      if (name === 'fixed') {
        expect(a).toMatchObject({ interpretedState: 'done' })
        expect(a.interpretation).toContain('修复解读')
      } else {
        expect(a).toMatchObject({ classifyState: 'classified', interpretedState: 'failed', reasonCode: 'hot-topic-no-output' })
        expect(a.interpretation).toBeUndefined()
        expect(JSON.parse(a.classificationJson ?? '{}').importance).toBe(4)
        if (name === 'still-empty') expect(JSON.parse(a.classificationJson ?? '{}').why).toBe('修复分类')
        else expect(JSON.parse(a.classificationJson ?? '{}').why).toBe('这条值得看')
      }
    }
  })

  it('分类六字段全无有效值：硬缺陷一次修复，修后仍无 → classify-failed:no-output、pending', async () => {
    const store = storeWithCapture()
    const { ask, calls } = makeAsk({
      detailByTag: { '#话题一': () => JSON.stringify({ classification: {}, interpretation: detailObject().interpretation }) },
      repairByTag: { '#话题一': () => JSON.stringify({ classification: {} }) }
    })
    const summary = await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW })
    expect(summary.failed).toBe(1)
    expect(calls.filter(call => call.startsWith('detail:#话题一'))).toHaveLength(2)
    const a = store.listTopicStates().find(state => state.slug === 'a')!
    expect(a).toMatchObject({ classifyState: 'pending', reasonCode: 'classify-failed:no-output' })
    expect(a.classificationJson).toBeUndefined()
  })

  it('market-info 失败留 pending；下一轮只补问这一问再走合并对象；false 不进入 detail；未判不调用 detail', async () => {
    const store = storeWithCapture()
    const first = makeAsk({ failInfoTags: ['#话题一'] })
    const summary1 = await processSquareHotTopicsBatch({ store, askAgent: first.ask, now: NOW })
    expect(summary1).toMatchObject({ pending: 3, classified: 2, failed: 1 })
    expect(first.calls.filter(call => call.startsWith('detail:#话题一'))).toHaveLength(0)
    const a1 = store.listTopicStates().find(state => state.slug === 'a')!
    expect(a1).toMatchObject({ classifyState: 'pending', reasonCode: 'classify-missing:market-info' })

    const second = makeAsk()
    const summary2 = await processSquareHotTopicsBatch({ store, askAgent: second.ask, now: NOW })
    expect(summary2).toMatchObject({ pending: 1, classified: 1, failed: 0 })
    expect(second.calls).toEqual(['info:#话题一', 'detail:#话题一#1'])
  })

  it('两阶段回调：先问完所有 market-info、await 回调（证明/推送先于 detail），再进入 detail；false 不 detail', async () => {
    const store = storeWithCapture()
    const events: string[] = []
    const { ask } = makeAsk({ marketInfoByTag: { '#话题二': '无' } })
    const wrapped: SquareHotTopicsAskPort = async (messages) => {
      const system = messages.find(message => message.role === 'system')!.content
      const user = messages.find(message => message.role === 'user')!.content
      const tag = topicOf(user)
      events.push(`${system.includes('有没有市场信息') ? 'info' : 'detail'}:${tag}`)
      return ask(messages)
    }
    const onMarketInfoDecided = vi.fn(async (entries: readonly { slug: string; marketInfo?: boolean }[]) => {
      await Promise.resolve()
      events.push(`callback:${entries.map(entry => `${entry.slug}=${String(entry.marketInfo)}`).join(',')}`)
    })
    await processSquareHotTopicsBatch({ store, askAgent: wrapped, now: NOW, onMarketInfoDecided })
    expect(onMarketInfoDecided).toHaveBeenCalledTimes(1)
    expect(onMarketInfoDecided.mock.calls[0]![0]).toEqual([
      { slug: 'a', marketInfo: true }, { slug: 'b', marketInfo: false }, { slug: 'c', marketInfo: true }
    ])
    const callbackIndex = events.findIndex(event => event.startsWith('callback:'))
    expect(callbackIndex).toBeGreaterThan(0)
    expect(events.slice(0, callbackIndex)).toEqual(['info:#话题一', 'info:#话题二', 'info:#话题三'])
    expect(events.slice(callbackIndex + 1)).toEqual(['detail:#话题一', 'detail:#话题三'])
    expect(events.some(event => event === 'detail:#话题二')).toBe(false)
  })

  it('回调抛错只 log，不拦合并对象落库', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk()
    const log = vi.fn()
    const summary = await processSquareHotTopicsBatch({
      store, askAgent: ask, now: NOW, log,
      onMarketInfoDecided: async () => { throw new Error('ledger-down') }
    })
    expect(summary).toMatchObject({ classified: 3, interpreted: 3, failed: 0 })
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.market-info'
    }))
  })

  it('原文包注入：available 时题面含来源/证据/抓取时刻且明确不重抓；proof 无/失败仍 detail 成功且不编来源', async () => {
    const store = storeWithCapture()
    const events: { tag: string; user: string; system: string }[] = []
    const { ask } = makeAsk()
    const wrapped: SquareHotTopicsAskPort = async (messages) => {
      const system = messages.find(message => message.role === 'system')!.content
      const user = messages.find(message => message.role === 'user')!.content
      events.push({ tag: topicOf(user), user, system })
      return ask(messages)
    }
    const proofOf = vi.fn((slug: string) => slug === 'a' ? ({
      slug: 'a', topicTag: '#话题一', topicUrl: `${BASE}a`, rank: 1, discussingCount: 100,
      firstSeenAt: '2026-12-09T02:00:00.000Z', marketInfo: true, state: 'proven' as const, attempts: 1,
      lastErrorCode: 'none' as const, sourceName: 'CoinDesk',
      sourceUrl: 'https://www.coindesk.com/markets/btc/', evidence: 'Bitcoin ETF inflows returned on Friday.',
      evidenceKind: 'fetched-article' as const, proofFetchedAt: '2026-12-09T01:55:00.000Z',
      eligible: true, updatedAt: '2026-12-09T01:55:00.000Z'
    }) satisfies HotTopicProofRecord : slug === 'b' ? ({
      slug: 'b', topicTag: '#话题二', topicUrl: `${BASE}b`, rank: 2, discussingCount: 50,
      firstSeenAt: '2026-12-09T02:00:00.000Z', marketInfo: true, state: 'unproven' as const, attempts: 1,
      lastErrorCode: 'none' as const, updatedAt: '2026-12-09T01:55:00.000Z'
    }) satisfies HotTopicProofRecord : undefined)
    await processSquareHotTopicsBatch({ store, askAgent: wrapped, now: () => '2026-12-09T02:01:00.000Z', proofOf })
    expect(proofOf.mock.calls.map(call => call[0])).toEqual(['a', 'b', 'c'])
    const detailA = events.find(event => event.tag === '#话题一' && event.system.includes('classification'))!
    const packA = detailA.user
    expect(packA).toContain('原文包状态：available')
    expect(packA).toContain('CoinDesk')
    expect(packA).toContain('https://www.coindesk.com/markets/btc/')
    expect(packA).toContain('Bitcoin ETF inflows returned on Friday.')
    expect(packA).toContain('2026-12-09T01:55:00.000Z')
    expect(detailA.system).toContain('不要调用 web_fetch/web_search')
    const detailB = events.find(event => event.tag === '#话题二' && event.system.includes('classification'))!
    expect(detailB.user).toContain('原文包状态：empty')
    expect(detailB.user).toContain('proof-unproven')
    expect(detailB.user).not.toContain('https://www.coindesk.com/markets/btc/')
    const detailC = events.find(event => event.tag === '#话题三' && event.system.includes('classification'))!
    expect(detailC.user).toContain('原文包状态：unavailable')
    expect(detailC.user).toContain('proof-missing')
    // 仍完整分类/解读
    expect(store.listTopicStates().filter(state => state.interpretedState === 'done')).toHaveLength(3)
  })

  it('历史已分类缺 marketInfo：只补问 market-info；有 → 保留既有分类并补一次合并解读；无 → false 不解读', async () => {
    const legacy = { importance: 4, eventKind: 'policy', why: '旧分类', marketImpact: true }
    const storeNone = storeWithCapture()
    storeNone.applyTopicClassification({ slug: 'a', classification: legacy, interpretedState: 'none' })
    const noneAsk = makeAsk({ marketInfoByTag: { '#话题一': '无' } })
    await processSquareHotTopicsBatch({ store: storeNone, askAgent: noneAsk.ask, now: NOW })
    const aNone = storeNone.listTopicStates().find(state => state.slug === 'a')!
    expect(JSON.parse(aNone.classificationJson ?? '{}')).toMatchObject({ marketInfo: false, why: '旧分类' })
    expect(aNone.interpretedState).toBe('none')
    expect(noneAsk.calls.filter(call => call.startsWith('detail:#话题一'))).toHaveLength(0)

    const storeYes = storeWithCapture()
    storeYes.applyTopicClassification({ slug: 'a', classification: legacy, interpretedState: 'none' })
    const yesAsk = makeAsk()
    await processSquareHotTopicsBatch({ store: storeYes, askAgent: yesAsk.ask, now: NOW })
    const aYes = storeYes.listTopicStates().find(state => state.slug === 'a')!
    expect(JSON.parse(aYes.classificationJson ?? '{}')).toMatchObject({ marketInfo: true, why: '旧分类', eventKind: 'policy' })
    expect(aYes.interpretedState).toBe('done')
    expect(aYes.interpretation).toContain('大家在争这件事')
    expect(yesAsk.calls.filter(call => call === 'info:#话题一' || call.startsWith('detail:#话题一'))).toHaveLength(2)
    expect(yesAsk.calls.filter(call => call.startsWith('detail:#话题一'))).toHaveLength(1)
  })

  it('不做内容门禁：importance 4 + 市场影响否仍解读；importance 2 不写解读；超长怪异措辞照结构接收', async () => {
    const store = storeWithCapture()
    const { ask } = makeAsk({
      detailByTag: {
        '#话题一': () => JSON.stringify(detailObject({
          classification: { ...detailObject().classification, marketImpact: false, why: '没有数字'.repeat(30), audience: '关心者'.repeat(20) },
          interpretation: { what: '怪异解读'.repeat(30), whyHot: '不引用排名'.repeat(30), whenCold: '随便'.repeat(30) }
        })),
        '#话题二': () => JSON.stringify(detailObject({
          classification: { ...detailObject().classification, importance: 2 },
          interpretation: detailObject().interpretation
        }))
      }
    })
    await processSquareHotTopicsBatch({ store, askAgent: ask, now: NOW })
    const states = new Map(store.listTopicStates().map(state => [state.slug, state]))
    expect(states.get('a')).toMatchObject({ importance: 4, interpretedState: 'done' })
    expect(JSON.parse(states.get('a')?.classificationJson ?? '{}').marketImpact).toBe(false)
    expect([...(JSON.parse(states.get('a')?.classificationJson ?? '{}').why as string)].length).toBeLessThanOrEqual(40)
    expect(states.get('b')).toMatchObject({ importance: 2, interpretedState: 'none' })
    expect(states.get('b')?.interpretation).toBeUndefined()
  })

  it('零待判也打一行分类日志；正常轮次打 pending/classified/failed/partial/interpreted', async () => {
    const empty = createSquareHotTopicsStore(':memory:')
    const log = vi.fn()
    await processSquareHotTopicsBatch({ store: empty, askAgent: vi.fn(), now: NOW, log })
    expect(log).toHaveBeenCalledWith('info', expect.any(String), expect.objectContaining({
      marker: 'mi.square-hot-topics.classify', pending: 0, classified: 0, failed: 0, partial: 0, interpreted: 0
    }))
  })
})
