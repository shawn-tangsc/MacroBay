import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'

import {
  configuredIntelligenceNewsAccess,
  configuredIntelligenceSelfRuntime,
  configureIntelligenceRuntime
} from './intelligenceRuntime'
import type { NewsHandoffAnswer } from './newsHandoffQuestion'
import type { NewsHandoffWriteInput } from './monkeyHandoffWrite'
import {
  queryMonkeyHandoffEvents,
  queryMonkeyHandoffLeads
} from '../public-query/intelligenceReadPorts'

const NOW = '2026-12-25T00:00:00.000Z'
const FRESH = '2026-12-24T21:00:00.000Z'
const STALE = '2026-12-23T20:00:00.000Z'
let dir: string | undefined
let jobRuntime: ReturnType<typeof createJobRuntime> | undefined

afterEach(() => {
  configureIntelligenceRuntime(undefined)
  jobRuntime?.stopAll()
  jobRuntime = undefined
  if (dir !== undefined) {
    rmSync(dir, { recursive: true, force: true })
    dir = undefined
  }
})

function configure(): void {
  dir = mkdtempSync(join(tmpdir(), 'intelligence-news-lead-'))
  jobRuntime = createJobRuntime()
  configureIntelligenceRuntime({
    productId: 'test-product',
    dataDir: dir,
    now: () => NOW,
    newId: () => 'id-1',
    jobRuntime,
    workerRuntime: {},
    eventBusRuntime: { publishDurably: vi.fn(async () => undefined) },
    ipc: { register: vi.fn(), emit: vi.fn() },
    notifications: { submit: vi.fn(), resolvePurgeChannels: vi.fn(), resolvePushChannels: vi.fn() },
    platformFetch: vi.fn(async () => new Response('{}')),
    structuredModelInvocation: { invoke: vi.fn(async () => ({})) },
    analysisRepository: { listConclusions: () => [], getSummary: () => undefined, predictionsOfConclusion: () => [] },
    readPorts: { get: () => undefined },
    getAppLanguage: async () => 'zh-CN',
    getTimeZone: () => 'UTC',
    getProviderState: async () => ({}),
    getNetworkSettings: async () => ({}),
    createPlatformWebSocket: () => (class {} as never)
  } as never)
}

function rumor(overrides: Partial<NewsHandoffAnswer> = {}): NewsHandoffAnswer {
  return {
    type: 'corporate-action',
    subject: 'NVIDIA',
    fact: 'NVIDIA 宣布新的资本安排。',
    confirmation: 'rumor',
    confirmationBasis: '单一来源',
    affectedSymbols: ['NVDA'],
    outOfPoolSymbols: [],
    gaps: ['单一来源'],
    ...overrides
  }
}

function official(overrides: Partial<NewsHandoffAnswer> = {}): NewsHandoffAnswer {
  return {
    type: 'corporate-action',
    subject: 'NVIDIA',
    fact: 'NVIDIA 宣布新的资本安排。',
    confirmation: 'official',
    confirmationBasis: '公司官网公告',
    affectedSymbols: ['NVDA'],
    outOfPoolSymbols: [],
    gaps: [],
    ...overrides
  }
}

function base(overrides: Partial<NewsHandoffWriteInput> = {}): NewsHandoffWriteInput {
  return {
    itemId: 'item-1',
    eventKind: 'corporate',
    title: 'NVIDIA announcement',
    score: 30,
    sensitivity: 'medium',
    dataCutoff: NOW,
    publishedAt: FRESH,
    storyKey: 'story:item-1',
    sourceId: 'binance-square-news',
    sourceName: 'Binance Square',
    sourceUrl: 'https://example.com/a',
    ...overrides
  }
}

describe('news lead 写侧接线（#13/#30）：合格 rumor → 辰龙 lead 读口，确认后升 event', () => {
  it('合格 rumor 写 lead（lead 读口可见、event 读口不可见）；official 同键升 event 后 lead 退出、deliveries=handoff、无降级', async () => {
    configure()
    const access = configuredIntelligenceNewsAccess()
    if (access === undefined) throw new Error('runtime not configured')
    await access.recordNewsHandoff(base({
      answer: rumor(),
      leadReason: '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。'
    }))

    const leads = await queryMonkeyHandoffLeads()
    expect(leads.items.map((item) => item.handoffId)).toEqual(['story:item-1'])
    const lead = leads.items[0]!
    expect(lead).toMatchObject({
      handoffKind: 'lead',
      sourceKind: 'news',
      title: 'NVIDIA announcement',
      messageId: 'item-1',
      reason: '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。',
      firstSeenAt: FRESH,
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'lead' }
    })
    if (lead.handoffKind !== 'lead') return
    expect(lead.sourceRef).toEqual({
      kind: 'news',
      itemId: 'item-1',
      sourceId: 'binance-square-news',
      sourceName: 'Binance Square',
      url: 'https://example.com/a',
      publishedAt: FRESH
    })
    for (const forbidden of ['confirmation', 'handoffDecision', 'type', 'magnitude', 'sensitivity', 'relatedReleaseKey']) {
      expect(lead, forbidden).not.toHaveProperty(forbidden)
    }
    expect((await queryMonkeyHandoffEvents()).items).toEqual([])

    // 确认（official）+ 过门槛 → 同键 event handoff；revision+1、firstSeenAt 保持、lead 读口退出。
    await access.recordNewsHandoff(base({ answer: official() }))
    expect((await queryMonkeyHandoffLeads()).items).toEqual([])
    const events = await queryMonkeyHandoffEvents()
    expect(events.items.map((item) => item.handoffId)).toEqual(['story:item-1'])
    const event = events.items[0]!
    expect(event).toMatchObject({
      handoffKind: 'event',
      handoffDecision: 'handoff',
      confirmation: 'official',
      firstSeenAt: FRESH,
      revision: 2,
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'handoff' }
    })

    // 已 handoff 后再遇 rumor → 仍 handoff、不降级；lead 读口仍为空。
    await access.recordNewsHandoff(base({ answer: rumor() }))
    const still = await queryMonkeyHandoffEvents()
    expect(still.items[0]).toMatchObject({ handoffKind: 'event', handoffDecision: 'handoff', confirmation: 'official', revision: 3 })
    expect((await queryMonkeyHandoffLeads()).items).toEqual([])
  })

  it('不合格 rumor（低影响 / 过 24h / 无证据 / 官方低影响）不进 lead 读口；existing lead 不被低影响 rumor 降级', async () => {
    configure()
    const access = configuredIntelligenceNewsAccess()
    if (access === undefined) throw new Error('runtime not configured')

    // 低影响 rumor：内部 event pending 留痕，但两个辰龙读口都不返回。
    await access.recordNewsHandoff(base({ storyKey: 'story:low', score: 23, sensitivity: 'medium', answer: rumor() }))
    // 过 24h rumor：不写 lead。
    await access.recordNewsHandoff(base({ storyKey: 'story:stale', publishedAt: STALE, answer: rumor() }))
    // 无证据 rumor：不写 lead。
    await access.recordNewsHandoff(base({ storyKey: 'story:no-evidence', answer: rumor({ fact: undefined, subject: undefined }) }))
    expect((await queryMonkeyHandoffLeads()).items).toEqual([])
    expect((await queryMonkeyHandoffEvents()).items).toEqual([])
    const store = configuredIntelligenceSelfRuntime()?.monkeyHandoffStore
    if (store === undefined) throw new Error('handoff store missing')
    expect(store.getByEventKey('monkey:story:low')).toMatchObject({ handoffKind: 'event', handoffDecision: 'pending' })
    expect(store.getByEventKey('monkey:story:stale')).toMatchObject({ handoffKind: 'event', handoffDecision: 'pending' })
    expect(store.getByEventKey('monkey:story:no-evidence')).toMatchObject({ handoffKind: 'event', handoffDecision: 'pending' })

    // 先建 lead，再用低影响 rumor 来看：原 lead 保留，不被降级。
    await access.recordNewsHandoff(base({ storyKey: 'story:keep', answer: rumor(), leadReason: '影响 BTC 现货' }))
    expect((await queryMonkeyHandoffLeads()).items.map((item) => item.handoffId)).toEqual(['story:keep'])
    await access.recordNewsHandoff(base({ storyKey: 'story:keep', score: 10, sensitivity: 'low', answer: rumor() }))
    const kept = await queryMonkeyHandoffLeads()
    expect(kept.items.map((item) => item.handoffId)).toEqual(['story:keep'])
    expect(kept.items[0]).toMatchObject({ handoffKind: 'lead', revision: 1 })

    // 官方 + 低影响：event not-handoff，退出 lead 读口；event 读口也不返回（只有 handoff 可见）。
    await access.recordNewsHandoff(base({
      storyKey: 'story:keep', score: 23, sensitivity: 'medium', answer: official()
    }))
    expect((await queryMonkeyHandoffLeads()).items).toEqual([])
    expect((await queryMonkeyHandoffEvents()).items).toEqual([])
    expect(store.getByEventKey('monkey:story:keep')).toMatchObject({
      handoffKind: 'event', handoffDecision: 'not-handoff', reasonCode: 'low-impact',
      deliveries: { reader: 'delivered', yishe: 'delivered', chenlong: 'not-handoff' }
    })
  })

  it('存量/历史 lead 语义不变：无关 event 行不因本笔改写；旧 pending event 不自动变 lead', async () => {
    configure()
    const store = configuredIntelligenceSelfRuntime()?.monkeyHandoffStore
    if (store === undefined) throw new Error('handoff store missing')
    // 模拟已有存量 event pending 行（非本笔写入，sourceKind 无关）：读口不返回、行不变。
    const legacy = store.upsert({
      handoffId: 'story:legacy',
      handoffKind: 'event',
      messageId: 'item-legacy',
      title: '旧 pending 事件',
      type: 'other',
      confirmation: 'rumor',
      confirmedAt: null,
      firstSeenAt: '2026-12-24T10:00:00.000Z',
      dataCutoff: '2026-12-24T10:05:00.000Z',
      magnitude: 'high',
      sensitivity: 'high',
      affectedInstruments: [],
      sources: [{ name: 'legacy' }],
      gaps: [],
      handoffDecision: 'pending'
    })
    expect(legacy.handoffKind).toBe('event')
    expect((await queryMonkeyHandoffLeads()).items).toEqual([])
    expect((await queryMonkeyHandoffEvents()).items).toEqual([])
    expect(store.getByEventKey('monkey:story:legacy')).toMatchObject({
      handoffKind: 'event', handoffDecision: 'pending', revision: 1
    })
  })
})
