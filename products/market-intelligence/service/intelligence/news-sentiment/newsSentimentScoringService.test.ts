import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { resetNewsSentimentAnalysisTrigger, setNewsSentimentAnalysisTrigger } from './newsSentimentAutoAnalysisReader'

import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationContracts'
import { createDefaultProviderState } from '@platform/ai/providers/providerStore'

import { NEWS_SENTIMENT_PROMPT_VERSION } from '../schema/newsSentiment'
import { NEWS_SENTIMENT_NOTIFICATION_AGENT_ID } from '../../../contracts/newsSentimentNotificationRole'
import { createNewsSentimentSqliteStore } from './newsSentimentStore'
import { createInMemoryNewsSentimentSettingsStorage, createNewsSentimentSettingsStore } from './newsSentimentSettingsStore'
import { createNewsSentimentScoringService, NEWS_SENTIMENT_FIELD_PROMPT_VERSION, type NewsSentimentInvoke } from './newsSentimentScoringService'
import { createNewsPushLedgerStore } from './newsPushLedgerStore'

const BODY =
  'The SEC approved rule changes that clear the way for options on spot Ether ETFs, a step the industry has sought for more than a year.'

function item(overrides: Record<string, unknown> = {}) {
  return {
    itemId: 'item-a',
    sourceId: 'coindesk-rss',
    title: 'SEC Approves Spot Ethereum ETF Options',
    summary: 'The approval clears the way for options on spot Ether ETFs.',
    url: 'https://www.coindesk.com/markets/eth-etf-options',
    publishedAt: '2026-10-24T12:00:00.000Z',
    detectedAt: '2026-10-24T12:01:00.000Z',
    language: 'en',
    ...overrides
  } as never
}

function readyProviders(): { state: ProviderState; providerId: string; modelId: string } {
  const state = createDefaultProviderState()
  const provider = state.providers[0]!
  const model = provider.models.find((entry) => entry.capabilities.chat)!
  provider.enabled = true
  provider.apiKey = 'test-key'
  provider.baseUrl = 'https://example.com/v1'
  return { state, providerId: provider.id, modelId: model.id }
}

function modelOutput() {
  return {
    polarity: 'bullish',
    strength: 4,
    confidence: 78,
    symbols: ['ETH'],
    reasonCode: 'etf-approval',
    evidenceQuote: 'approved rule changes that clear the way for options on spot Ether ETFs',
    // 闭集事件类别（架构师 2026-12-02 阻断 1）：不写就是 `other`，两条报道不会连边。
    eventKind: 'etf-approval',
    caveats: []
  }
}

/**
 * 2026-12-10：没正文就不评分（直接升级给申猴）。测归并/重试/落库的用例
 * 与正文无关，给它们补上可用正文，别让它们惄惄变成「被升级掉」。
 */
function seedBodies(store: ReturnType<typeof createNewsSentimentSqliteStore>, items: readonly { itemId: string }[]): void {
  for (const candidate of items) {
    store.upsertDocument({
      itemId: candidate.itemId,
      sourceId: 'coindesk-rss',
      url: `https://www.coindesk.com/${candidate.itemId}`,
      fetchedAt: '2026-10-24T12:05:00.000Z',
      bodyText: BODY,
      bodyChars: BODY.length,
      state: 'available'
    })
  }
}

async function harness(options: {
  withModel: boolean
  items?: unknown[]
  output?: () => Record<string, unknown>
  alertLedger?: string
  submitAlert?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** 「新抓到的舆情」桌面提醒的提交点（与阈值推送共用同一个平台入口，但断言分开看）。 */
  submitNotice?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  timeZone?: string
  /** 传进来就复用同一个库：用来验「同一条第二次判定」这类跨两轮的行为。 */
  store?: ReturnType<typeof createNewsSentimentSqliteStore>
  /** 第二轮的「现在」要往后挪：判定表按 (item_id, scored_at) 唯一。 */
  now?: string
}) {
  const store = options.store ?? createNewsSentimentSqliteStore(':memory:')
  store.upsertDocument({
    itemId: 'item-a',
    sourceId: 'coindesk-rss',
    url: 'https://www.coindesk.com/x',
    fetchedAt: '2026-10-24T12:05:00.000Z',
    bodyText: BODY,
    bodyChars: BODY.length,
    state: 'available'
  })
  // 2026-12-10：没有正文就**不评分**（正文缺失直接升级给申猴）。这些用例测的是归并/重试/落库，
  // 与正文无关——给每条待评的条目都补一份可用正文，别让它们悄悄变成「被升级掉」。
  for (const candidate of (options.items ?? [item()]) as { itemId?: string; title?: string }[]) {
    const itemId = candidate.itemId
    if (itemId === undefined) continue
    store.upsertDocument({
      itemId,
      sourceId: 'coindesk-rss',
      url: `https://www.coindesk.com/${itemId}`,
      fetchedAt: '2026-10-24T12:05:00.000Z',
      bodyText: BODY,
      bodyChars: BODY.length,
      state: 'available'
    })
  }
  const { state, providerId, modelId } = readyProviders()
  const invoke = vi.fn(async () => ({
    ok: true as const,
    output: options.output?.() ?? modelOutput(),
    providerId,
    modelId,
    trace: { taskId: 't', durationMs: 1 }
  })) as unknown as NewsSentimentInvoke

  const service = createNewsSentimentScoringService({
    pipeline: { listItems: () => (options.items ?? [item()]) as never[] },
    store,
    settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
    ...(options.withModel
      ? {
          getProviderState: async () => state,
          getModelDefaults: async () => ({
            assistantModelId: '',
            agentModelId: '',
            fastModelId: `${providerId}:${modelId}`,
            translationModelId: '',
            imageModelId: ''
          })
        }
      : {}),
    invoke,
    now: () => options.now ?? '2026-10-24T13:00:00.000Z',
    ...(options.alertLedger || options.submitNotice
      ? {
          notificationDelivery: {
            ledgerPath: options.alertLedger ?? ':memory:',
            submit:
              options.submitAlert ??
              options.submitNotice ??
              (async (): Promise<NotificationSubmitOutcome> => ({ kind: 'accepted', recordId: 'r', levels: ['center'], suppressedLevels: [] })),
            timeZone: () => options.timeZone ?? 'Asia/Shanghai'
          }
        }
      : {})
  })
  return { store, service, invoke, modelRef: `${providerId}:${modelId}` }
}

describe('newsSentimentScoringService', () => {
  it('model unavailable: no judgment, no rules row, every item unscored', async () => {
    // 2026-12-07 口径：评分只认模型。模型不可用不写规则行——没判就是没判，不造假判定。
    const { service, store } = await harness({
      withModel: false,
      items: [
        item({ itemId: 'item-a' }),
        item({
          itemId: 'item-b',
          title: 'JPMorgan and DBS complete cross-border payment trial',
          summary: 'The banks said the tokenised deposit pilot carries no direct crypto market impact.',
          publishedAt: '2026-10-24T11:00:00.000Z'
        })
      ]
    })
    const result = await service.scoreItems({})

    expect(result).toMatchObject({ processed: 0, rules: 0, unjudged: 2 })
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
    expect(store.getLatestSentiment('item-b', '2026-10-24T13:00:00.000Z')).toBeUndefined()
    expect(Object.values(result.unscored).reduce((sum, count) => sum + count, 0)).toBe(2)
    expect(result).not.toHaveProperty('triggerCandidates')
  })

  it('stores a model judgment with its engine version', async () => {
    const { store, service, invoke } = await harness({ withModel: true })
    const result = await service.scoreItems({ itemIds: ['item-a'] })

    expect(result).toMatchObject({ processed: 1, model: 1, rules: 0 })
    expect(invoke).toHaveBeenCalledTimes(1)
    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(record).toMatchObject({
      engine: 'model',
      polarity: 'bullish',
      symbols: ['ETH'],
      // 版本号从常量取：提示词升版时这条断言不该跟着红，它验的是「记录写了版本」。
      promptVersion: NEWS_SENTIMENT_PROMPT_VERSION
    })
    expect(record?.modelRef).toMatch(/.+:.+/)
  })

  it('carries the Chinese title from the same scoring call, without a second call', async () => {
    const { store, service, invoke } = await harness({ withModel: true, output: () => ({ ...modelOutput(), titleZh: '美联储推进《清晰法案》' }) })
    await service.scoreItems({ itemIds: ['item-a'] })

    // 同一次调用的判据：调用计数，不是「结果里有译文」。
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')?.titleZh).toBe('美联储推进《清晰法案》')
  })

  it('drops an over-long Chinese title instead of showing a broken headline', async () => {
    const { store, service, invoke } = await harness({ withModel: true, output: () => ({ ...modelOutput(), titleZh: '中'.repeat(91) }) })
    await service.scoreItems({ itemIds: ['item-a'] })

    // 数据侧兜底：>90 字视为没有译文，回落原文；情绪判定本身不受影响。
    expect(invoke).toHaveBeenCalledTimes(1)
    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(record?.titleZh).toBeUndefined()
    expect(record).toMatchObject({ engine: 'model', polarity: 'bullish' })
  })

  it('quietly omits a missing Chinese title and still judges the item', async () => {
    const { store, service, invoke } = await harness({ withModel: true })
    await service.scoreItems({ itemIds: ['item-a'] })

    expect(invoke).toHaveBeenCalledTimes(1)
    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(record?.titleZh).toBeUndefined()
    expect(record).toMatchObject({ engine: 'model', polarity: 'bullish' })
  })

  it('gives two reports of one event one story key and stores entities and why', async () => {
    // 名字已是规范化形态：规范化由 `parseNewsSentimentEntities` 负责，这里验的是接线。
    const entities = [
      { name: 'democrats', kind: 'org' },
      { name: 'us midterm elections', kind: 'event' },
      { name: 'bitcoin', kind: 'asset' }
    ]
    const { store, service } = await harness({
      withModel: true,
      items: [
        // 两条相隔 43 分钟：2026-12-02 起同一故事的相邻条目必须 ≤2 小时（架构师 §2 ②），
        // 原来 5 小时 43 分的 fixture 在新口径下本来就该拆成两条故事。
        item({ itemId: 'item-a', publishedAt: '2026-10-24T04:55:00.000Z', title: 'Democrats surge toward Senate and House majorities' }),
        item({ itemId: 'item-b', publishedAt: '2026-10-24T05:38:00.000Z', title: 'Analysts react to the new blue Congress' })
      ],
      output: () => ({ ...modelOutput(), entities, why: '选举结果改变监管预期。' })
    })

    await expect(service.scoreItems({})).resolves.toMatchObject({ processed: 2, model: 2 })
    const first = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    const second = store.getLatestSentiment('item-b', '2026-10-24T13:00:00.000Z')
    // 一轮按最新优先：较晚发布那条先评出来、先拿到键；较早那条随后并入它。
    // 键只锚在「第一个拿到键的报道」上，同一件事因此只有一个键。
    expect(second?.storyKey).toBe('story:2026-10-24:item-b')
    expect(first?.storyKey).toBe('story:2026-10-24:item-b')
    expect(second?.entities?.map((entity) => entity.name).sort()).toEqual([
      'bitcoin',
      'democrats',
      'us midterm elections'
    ])
    expect(second?.why).toBe('选举结果改变监管预期。')
  })

  it('sends no threshold alert while the outlet is not switched on, and a submission failure does not fail the pass', async () => {
    const submitAlert = vi.fn(async (_request: NotificationSubmitRequest) => {
      throw new Error('notification runtime is down')
    })
    const { store, service } = await harness({ withModel: true, alertLedger: ':memory:', submitAlert })
    await expect(service.scoreItems({ itemIds: ['item-a'] })).resolves.toMatchObject({ processed: 1 })
    // 开关默认关（账本里没有水位）：**阈值推送**一条都没提交。桌面提醒是另一条事件，由它自己的
    // 到达判据决定（R40），这里只钉阈值那一条不会因为开关没开就发出去。
    const alertCalls = submitAlert.mock.calls.filter((call) => call[0].eventTypeId === 'market-intelligence.sentiment.alert')
    expect(alertCalls).toHaveLength(0)
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeDefined()
  })

  it('records a submission the platform merged as failed + terminal, and never re-submits it', async () => {
    // 端到端一笔：平台的 `merged` 一路走到账本上，必须是 `failed` 的**终态**——
    // 记 `pushed` 是撒谎（读者没单独收到），记成可重试的 `failed` 会让一个已被合并的条目无限重试。
    const dir = mkdtempSync(join(tmpdir(), 'news-ledger-handoff-'))
    const ledgerPath = join(dir, 'ledger.sqlite')
    const before = createNewsPushLedgerStore(ledgerPath)
    before.enableOutlet({ at: '2026-10-24T11:00:00.000Z', baselineItemIds: [] })
    before.close()

    const submitAlert = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => ({
      kind: 'merged',
      recordId: 'record-1',
      occurrenceCount: 2,
      mergedEventTypes: ['market-intelligence.sentiment.alert']
    }))
    const first = await harness({
      withModel: true,
      alertLedger: ledgerPath,
      submitAlert,
      // 有归并键才谈得上推（闸门第三条）：实体由模型输出给，这里给一份最小的。
      output: () => ({ ...modelOutput(), entities: [{ name: 'sec', kind: 'org' }] })
    })
    const { service } = first

    await service.scoreItems({ itemIds: ['item-a'] })
    // eslint-disable-next-line no-console
    console.log('DEBUG calls', submitAlert.mock.calls.map((call) => call[0].eventTypeId).join(','))
    console.log('DEBUG watermark in file', (() => { const l = createNewsPushLedgerStore(ledgerPath); const w = l.readWatermark(); const c = l.count(); l.close(); return `${w} count=${c}` })())

    const ledger = createNewsPushLedgerStore(ledgerPath)
    try {
      expect(ledger.statusOf('item-a')).toMatchObject({
        status: 'failed',
        reasonCode: 'submit-merged-no-repush',
        terminal: true
      })
      expect(ledger.has('item-a', '2026-10-24T15:00:00.000Z')).toBe(true)
    } finally {
      ledger.close()
    }

    // 第二条同样的判定：账本按住，平台不再收到第二次提交。
    const second = await harness({
      withModel: true,
      alertLedger: ledgerPath,
      submitAlert,
      now: '2026-10-24T14:00:00.000Z',
      output: () => ({ ...modelOutput(), entities: [{ name: 'sec', kind: 'org' }] })
    })
    await second.service.scoreItems({ itemIds: ['item-a'] })
    // 只看阈值推送那一条（桌面到达提醒是另一条事件，它会照常再发一次，与账本无关）。
    const alertCalls = submitAlert.mock.calls.filter((call) => call[0].eventTypeId === 'market-intelligence.sentiment.alert')
    expect(alertCalls).toHaveLength(1)
  })

  it('marks the alert with the producing role, so a phone reply lands back on the sentiment analyst', async () => {
    // 用户 2026-12-06：手机上回复一条推送后再提问，问题要落回**发这条推送的角色**。
    // 字段在平台侧是可选的，但这条线必须传——不传，平台只能记「查不到来源」并把回复交给默认角色
    // （数字货币市场解读员），读者问舆情却得到另一条线的答案。
    const dir = mkdtempSync(join(tmpdir(), 'news-alert-role-'))
    const ledgerPath = join(dir, 'ledger.sqlite')
    const before = createNewsPushLedgerStore(ledgerPath)
    before.enableOutlet({ at: '2026-10-24T11:00:00.000Z', baselineItemIds: [] })
    before.close()

    const submitAlert = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => ({
      kind: 'accepted',
      recordId: 'record-1',
      levels: ['channel'],
      suppressedLevels: []
    }))
    const { service } = await harness({
      withModel: true,
      alertLedger: ledgerPath,
      submitAlert,
      // 有归并键才谈得上推：实体由模型输出给，这里给一份最小的。
      output: () => ({ ...modelOutput(), entities: [{ name: 'sec', kind: 'org' }] })
    })

    await service.scoreItems({ itemIds: ['item-a'] })

    const alertCalls = submitAlert.mock.calls.filter((call) => call[0].eventTypeId === 'market-intelligence.sentiment.alert')
    expect(alertCalls).toHaveLength(1)
    // 钉在**提交那一刻的实参**上：常量对、请求里没带，等于没做。
    expect(alertCalls[0]![0].sourceAgentId).toBe(NEWS_SENTIMENT_NOTIFICATION_AGENT_ID)
  })

  it('an unscored item has no record at all, so it can never be pushed', async () => {
    const { store, service } = await harness({ withModel: false })
    const result = await service.scoreItems({ itemIds: ['item-a'] })
    expect(result).toMatchObject({ processed: 0, rules: 0, unjudged: 1 })
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
  })

  it('never lets rules overwrite an existing model judgment', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({
      itemId: 'item-a', sourceId: 'coindesk-rss', publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-24T12:05:00.000Z', polarity: 'neutral', strength: 1, confidence: 95,
      symbols: [], reasonCode: 'non-crypto-corporate-legal', engine: 'model', modelRef: 'p:m',
      promptVersion: NEWS_SENTIMENT_PROMPT_VERSION, caveats: []
    })
    const { service } = await harness({ withModel: false, store })
    const result = await service.scoreItems({})

    // 模型判定已存在：这一轮规则不可用也不许写第二行，item 直接算当前、被跳过。
    expect(result).toMatchObject({ processed: 0, rules: 0, skipped: 1 })
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toMatchObject({ engine: 'model', polarity: 'neutral' })
  })

  it('does not fall back to rules when the model output fails validation', async () => {
    const { store, service, invoke } = await harness({ withModel: true })
    ;(invoke as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(async (request: { parse: (value: unknown) => unknown }) => ({
      ok: true,
      output: request.parse({ polarity: 'not-a-direction' }),
      providerId: 'p',
      modelId: 'm',
      trace: { taskId: 't', durationMs: 1 }
    }))

    const result = await service.scoreItems({ itemIds: ['item-a'] })
    expect(result).toMatchObject({ rules: 0, model: 0, unjudged: 1, modelCalls: 1 })
    expect(result.unscored).toMatchObject({ 'model-invalid-output': 1 })
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
  })

  it('no model resolves: no call, no judgment, no rules row', async () => {
    const { store, service, invoke } = await harness({ withModel: false })
    const result = await service.scoreItems({ itemIds: ['item-a'] })

    expect(result).toMatchObject({ processed: 0, rules: 0, unjudged: 1 })
    expect(invoke).not.toHaveBeenCalled()
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
  })

  it('skips OKX campaign announcements outside the three admitted types', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const invoke = vi.fn()
    const service = createNewsSentimentScoringService({
      pipeline: {
        listItems: () => [item({ sourceId: 'okx-latest-announcements', summary: 'announcements-p2p-trading' })]
      },
      store,
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      invoke: invoke as unknown as NewsSentimentInvoke,
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const result = await service.scoreItems({ itemIds: ['item-a'] })
    expect(result.skipped).toBe(1)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('does not rescore an item already judged by the same engine version', async () => {
    const { service, invoke } = await harness({ withModel: true })
    await service.scoreItems({ itemIds: ['item-a'] })
    const second = await service.scoreItems({ itemIds: ['item-a'] })

    expect(second.skipped).toBe(1)
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})

describe('newsSentimentScoringService budget, retry and fallback', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']

  function makeService(invoke: NewsSentimentInvoke, count: number) {
    const store = createNewsSentimentSqliteStore(':memory:')
    const { state, providerId, modelId } = readyProviders()
    // 标题命中 delisting 规则：这几条测的是「模型没给答案 → 规则兜底写行 + caveat」，
    // 而 2026-11-18 起「规则没命中」不再写判定（见 `newsSentimentRules`），所以夹具必须是真命中的。
    const items = ids.slice(0, count).map((id, index) => item({ itemId: `item-${id}`, title: `Binance Will Delist XYZ ${id}`, publishedAt: `2026-10-24T12:${String(index).padStart(2, '0')}:00.000Z` }))
    // 2026-12-10：没有正文就不评分（直接升级给申猴）。这些用例测的是重试/失败降级，
    // 给每条补一份可用正文，别让它们悄悄走成「被升级」。
    for (const candidate of items as { itemId: string }[]) {
      store.upsertDocument({
        itemId: candidate.itemId,
        sourceId: 'coindesk-rss',
        url: `https://www.coindesk.com/${candidate.itemId}`,
        fetchedAt: '2026-10-24T12:05:00.000Z',
        bodyText: BODY,
        bodyChars: BODY.length,
        state: 'available'
      })
    }
    const service = createNewsSentimentScoringService({
      pipeline: { listItems: () => items },
      store,
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      getProviderState: async () => state,
      getModelDefaults: async () => ({
        assistantModelId: '',
        agentModelId: '',
        fastModelId: `${providerId}:${modelId}`,
        translationModelId: '',
        imageModelId: ''
      }),
      invoke,
      now: () => '2026-10-24T13:00:00.000Z'
    })
    return { store, service }
  }

  const failing = () => vi.fn(async () => { throw new Error('provider down') }) as unknown as NewsSentimentInvoke

  it('retries a failed call once, so one hiccup does not become a rule judgment', async () => {
    const { providerId, modelId } = readyProviders()
    let calls = 0
    const invoke = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new Error('provider down')
      return { ok: true as const, output: modelOutput(), providerId, modelId, trace: { taskId: 't', durationMs: 1 } }
    }) as unknown as NewsSentimentInvoke
    const { service, store } = makeService(invoke, 1)

    const result = await service.scoreItems({ itemIds: ['item-a'] })
    expect(result).toMatchObject({ model: 1, rules: 0, modelCalls: 2 })
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')?.engine).toBe('model')
  })

  it('does not retry an invalid output: the model already answered', async () => {
    const invoke = vi.fn(async (request: { parse: (value: unknown) => unknown }) => ({
      ok: true as const,
      output: request.parse({ polarity: 'sideways' }),
      providerId: 'p', modelId: 'm', trace: { taskId: 't', durationMs: 1 }
    })) as unknown as NewsSentimentInvoke
    const { service, store } = makeService(invoke, 1)

    const result = await service.scoreItems({ itemIds: ['item-a'] })
    expect(result).toMatchObject({ model: 0, rules: 0, unjudged: 1, modelCalls: 1 })
    expect(result.unscored).toMatchObject({ 'model-invalid-output': 1 })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
  })

  it('stops calling the model after three consecutive failures', async () => {
    const invoke = failing()
    const { service, store } = makeService(invoke, 6)

    const result = await service.scoreItems({ limit: 10 })
    // Three items x (call + retry), then the rest go straight to degraded (no rules fallback).
    expect(invoke).toHaveBeenCalledTimes(6)
    expect(result).toMatchObject({ model: 0, rules: 0, modelCalls: 6, unjudged: 6 })
    expect(result.unscored).toMatchObject({ 'model-unavailable': 3, 'model-degraded': 3 })
    // No judgment rows: these items stay unscored and are retried next round.
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
  })

  it('spends retries from the same pass allowance instead of a second counter', async () => {
    const invoke = failing()
    const { service, store } = makeService(invoke, 3)

    const result = await service.scoreItems({ limit: 3 })
    expect(result).toMatchObject({ model: 0, rules: 0, modelCalls: 3, unjudged: 3 })
    expect(invoke).toHaveBeenCalledTimes(3)
    // The pass ran out mid-item; the unscored reasons say why the rest have no model answer.
    expect(result.unscored['model-budget-exhausted']).toBeGreaterThan(0)
  })
})

describe('unjudged items: no fake low, no starvation, and they come back', () => {
  /** 一条规则一个都不命中的标题：未判定那一路的夹具。 */
  const quiet = (index: number) => item({
    itemId: `quiet-${index}`,
    title: `Weekly recap ${index}: a quiet weekend in crypto markets`,
    summary: 'Nothing moved much.',
    publishedAt: `2026-10-24T12:${String(index % 60).padStart(2, '0')}:00.000Z`
  })

  it('keeps trying newer items after a round where the model failed and nothing matched a rule', async () => {
    // 饿死场景：模型整轮失败 + 规则也不命中 ⇒ 这一轮一条行都不写。若不做处理，下一轮还是同样的
    // 最新 20 条进候选，第 21 条以后永远排不到。进程内的「试过没判出来」集合把它们排到末尾。
    const tried: string[] = []
    const invoke = vi.fn(async (request: { taskId: string }) => {
      tried.push(request.taskId.split(':').pop()!)
      throw new Error('provider down')
    }) as unknown as NewsSentimentInvoke
    const items = Array.from({ length: 24 }, (_, index) => quiet(index))
    const store = createNewsSentimentSqliteStore(':memory:')
    seedBodies(store, items)
    const service = createNewsSentimentScoringService({
      pipeline: { listItems: () => items } as never,
      store,
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      getProviderState: async () => readyProviders().state,
      getModelDefaults: async () => {
        const { providerId, modelId } = readyProviders()
        return { assistantModelId: '', agentModelId: '', fastModelId: `${providerId}:${modelId}`, translationModelId: '', imageModelId: '' }
      },
      invoke,
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const first = await service.scoreItems({ limit: 20 })
    expect(first).toMatchObject({ processed: 0, unjudged: 20 })
    const firstPass = new Set(tried)
    tried.length = 0

    const second = await service.scoreItems({ limit: 20 })
    expect(second.processed).toBe(0)
    // 上一轮试过的那批让位：这一轮**拿到模型调用的前三条**不再是上一轮那三条。没有这个让位，
    // 每轮都会把有限的模型尝试耗在同样几条上，其余条目永远轮不到。
    const newlyReached = tried.filter((itemId) => !firstPass.has(itemId))
    expect(newlyReached.length).toBeGreaterThan(0)
    expect(tried.slice(0, 3).some((itemId) => firstPass.has(itemId))).toBe(false)
  })

  it('picks the same unjudged item again on the next pass — it is not excluded, only deprioritised', async () => {
    // 产品钉住的前提：空态那两句「开启后 / 恢复后会判出来」只有在「未判定条目一直留在候选里、
    // 下一轮仍被捡起」时才是真话。这条单独钉它（与饿死控制互补：那条保证**不饿死**，这条保证
    // **不被排除**）。以后有人加一句「未判定不重试」，这里就红。
    const tried: string[] = []
    let modelDown = true
    const invoke = vi.fn(async (request: { taskId: string }) => {
      tried.push(request.taskId.split(':').pop()!)
      if (modelDown) throw new Error('provider down')
      return { ok: true as const, output: modelOutput(), providerId: 'p', modelId: 'm', trace: { taskId: 't', durationMs: 1 } }
    }) as unknown as NewsSentimentInvoke
    const store = createNewsSentimentSqliteStore(':memory:')
    seedBodies(store, [quiet(4)])
    const { state, providerId, modelId } = readyProviders()
    const service = createNewsSentimentScoringService({
      pipeline: { listItems: () => [quiet(4)] } as never,
      store,
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      getProviderState: async () => state,
      getModelDefaults: async () => ({ assistantModelId: '', agentModelId: '', fastModelId: `${providerId}:${modelId}`, translationModelId: '', imageModelId: '' }),
      invoke,
      now: () => '2026-10-24T13:00:00.000Z'
    })

    await service.scoreItems({ limit: 5 })
    expect(store.getLatestSentiment('quiet-4', '2026-10-24T13:00:00.000Z')).toBeUndefined()
    tried.length = 0

    // 第二轮：模型仍然坏着，但这条**照样被选中**（模型又被请求了一次）。
    const second = await service.scoreItems({ limit: 5 })
    expect(tried).toContain('quiet-4')
    expect(second.unjudged).toBe(1)
  })

  it('writes the judgment as soon as the model answers, so an unjudged item is never lost', async () => {
    let modelDown = true
    const invoke = vi.fn(async () => {
      if (modelDown) throw new Error('provider down')
      return { ok: true as const, output: modelOutput(), providerId: 'p', modelId: 'm', trace: { taskId: 't', durationMs: 1 } }
    }) as unknown as NewsSentimentInvoke
    const items = [quiet(1)]
    const store = createNewsSentimentSqliteStore(':memory:')
    seedBodies(store, items)
    const { state, providerId, modelId } = readyProviders()
    const service = createNewsSentimentScoringService({
      pipeline: { listItems: () => items } as never,
      store,
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      getProviderState: async () => state,
      getModelDefaults: async () => ({ assistantModelId: '', agentModelId: '', fastModelId: `${providerId}:${modelId}`, translationModelId: '', imageModelId: '' }),
      invoke,
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const failedPass = await service.scoreItems({ limit: 5 })
    expect(failedPass.unjudged).toBe(1)
    expect(store.getLatestSentiment('quiet-1', '2026-10-24T13:00:00.000Z')).toBeUndefined()

    modelDown = false
    const recovered = await service.scoreItems({ limit: 5 })
    expect(recovered).toMatchObject({ processed: 1, unjudged: 0 })
    expect(store.getLatestSentiment('quiet-1', '2026-10-24T13:00:00.000Z')?.engine).toBe('model')
  })
})

describe('the scoring service exposes the push threshold it judges with', () => {
  function serviceWithThresholdFile(thresholdFilePath: string) {
    return createNewsSentimentScoringService({
      pipeline: { listItems: () => [item()] },
      store: createNewsSentimentSqliteStore(':memory:'),
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      invoke: vi.fn() as unknown as NewsSentimentInvoke,
      now: () => '2026-10-24T13:00:00.000Z',
      notificationDelivery: {
        ledgerPath: join(mkdtempSync(join(tmpdir(), 'news-ledger-')), 'ledger.sqlite'),
        thresholdFilePath,
        submit: async (): Promise<NotificationSubmitOutcome> => ({ kind: 'accepted', recordId: 'r', levels: ['center'], suppressedLevels: [] })
      }
    })
  }

  it('reads the same instance the alert gate reads, so a saved threshold shows up at once', () => {
    const thresholdFilePath = join(mkdtempSync(join(tmpdir(), 'news-threshold-')), 'threshold.json')
    const service = serviceWithThresholdFile(thresholdFilePath)
    // 文件还不存在：与判定同一个缺省（中），不是另编一个值。
    expect(service.readPushThreshold()).toBe('medium')
    service.pushThreshold!.write({ pushThreshold: 'low' })
    expect(service.readPushThreshold()).toBe('low')
  })

  it('falls back to the gate’s default when no threshold storage is wired', () => {
    const service = createNewsSentimentScoringService({
      pipeline: { listItems: () => [item()] },
      store: createNewsSentimentSqliteStore(':memory:'),
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      invoke: vi.fn() as unknown as NewsSentimentInvoke,
      now: () => '2026-10-24T13:00:00.000Z'
    })
    expect(service.readPushThreshold()).toBe('medium')
    expect(service.pushThreshold).toBeUndefined()
  })
})

describe('prompt version: stamped on new judgments, and never a reason to re-judge history', () => {
  it('writes the current prompt version on a fresh model judgment', async () => {
    const { service, store } = await harness({ withModel: true })
    await service.scoreItems({ itemIds: ['item-a'] })
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')?.promptVersion).toBe(NEWS_SENTIMENT_PROMPT_VERSION)
  })

  it('re-judges nothing when only the prompt version moved: 0 re-judged, 0 model calls, same strength', async () => {
    // 用户 2026-11-18 口径：历史不动、新条目用新尺。升版本不许把 721 条历史变成「待判」——
    // 那要再花 36 轮 × 20 条模型调用把整库刷一遍。
    const { service, store, invoke, modelRef } = await harness({ withModel: true })
    store.upsertSentiment({
      itemId: 'item-a', sourceId: 'coindesk-rss', publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-23T09:00:00.000Z', polarity: 'bearish', strength: 4, confidence: 75,
      symbols: ['BTC'], reasonCode: 'old-rule', engine: 'model', modelRef,
      promptVersion: 'news-polarity-v2', caveats: []
    })

    const result = await service.scoreItems({ itemIds: ['item-a'] })

    expect(result.processed).toBe(0)
    expect(result.modelCalls).toBe(0)
    expect(invoke).not.toHaveBeenCalled()
    const row = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(row?.promptVersion).toBe('news-polarity-v2')
    expect(row?.strength).toBe(4)
    expect(row?.polarity).toBe('bearish')
  })

  it('still re-judges when the model behind the judgment changed', async () => {
    // 去掉的只是「提示词版本」这一项；供应商/模型换了仍然要重判（那是另一台模型给的判断）。
    const { service, store, invoke } = await harness({ withModel: true })
    store.upsertSentiment({
      itemId: 'item-a', sourceId: 'coindesk-rss', publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-23T09:00:00.000Z', polarity: 'bearish', strength: 4, confidence: 75,
      symbols: ['BTC'], reasonCode: 'old-rule', engine: 'model', modelRef: 'someone-else:old-model',
      promptVersion: 'news-polarity-v2', caveats: []
    })

    const result = await service.scoreItems({ itemIds: ['item-a'] })

    expect(result.processed).toBe(1)
    expect(invoke).toHaveBeenCalledTimes(1)
    const row = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(row?.promptVersion).toBe(NEWS_SENTIMENT_PROMPT_VERSION)
    // 旧行没有被就地改写：按它当时的 asOf 读，仍然是 v2。
    expect(store.getLatestSentiment('item-a', '2026-10-23T10:00:00.000Z')?.promptVersion).toBe('news-polarity-v2')
  })
})

describe('one desktop notice per non-low story that just arrived (R40)', () => {
  const accepted = async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> =>
    ({ kind: 'accepted', recordId: 'r', levels: ['desktop'], suppressedLevels: [] })

  /** 判据①：非低条目入库 → 桌面恰好一条，且动作与行为一致（这一版不许写「查看这条」）。 */
  it('rings the desktop exactly once for a non-low story, and the action only opens the page', async () => {
    const submitNotice = vi.fn(accepted)
    const { service } = await harness({ withModel: true, submitNotice })

    await service.scoreItems({ itemIds: ['item-a'] })

    expect(submitNotice).toHaveBeenCalledTimes(1)
    const request = submitNotice.mock.calls[0]![0] as NotificationSubmitRequest
    expect(request.eventTypeId).toBe('market-intelligence.news.item-arrived')
    // 标题：来源 · 条目标题（源与主体都在）。
    expect(request.rendered?.['zh-CN']?.title).toContain('·')
    expect(request.rendered?.['zh-CN']?.title).toContain('SEC Approves Spot Ethereum ETF Options')
    // 正文：偏向 · 时间（判定已出，所以不会有「判定中」）。
    expect(request.rendered?.['zh-CN']?.body).toContain('偏多')
    expect(request.rendered?.['zh-CN']?.body).toMatch(/\d{2}-\d{2} \d{2}:\d{2}/u)
    // 动作：只到舆情页，标签是「打开舆情」——写了「查看这条」就是撒谎（判据⑤）。
    expect(request.actions).toHaveLength(1)
    expect(request.actions[0]?.id).toBe('open-sentiment')
    expect(request.actions[0]?.kind).toBe('open')
    expect(request.actions[0]?.labelRef).toMatchObject({ scope: 'product', key: 'notification.action.market-intelligence.open-sentiment' })
    expect(JSON.stringify(request.rendered)).not.toContain('查看这条')
    expect(JSON.stringify(request.rendered)).not.toContain('View this')
  })

  it('stays silent for a model-judged low tier: strength 1', async () => {
    const submitNotice = vi.fn(accepted)
    const { service } = await harness({
      withModel: true,
      submitNotice,
      output: () => ({ ...modelOutput(), strength: 1 })
    })

    const result = await service.scoreItems({ itemIds: ['item-a'] })

    expect(result).toMatchObject({ processed: 1, unjudged: 0 })
    expect(submitNotice).not.toHaveBeenCalled()
  })

  it('stays silent when nothing could be judged at all, and writes no row', async () => {
    // 规则没命中 + 没有模型 → 这条保持「未判定」：不写行、不弹桌面。写一条 neutral/1 就是「假低」。
    const submitNotice = vi.fn(accepted)
    const { service, store } = await harness({
      withModel: false,
      submitNotice,
      items: [item({ title: 'Weekly recap: a quiet weekend in crypto markets', summary: 'Nothing moved much.' })]
    })

    const result = await service.scoreItems({ itemIds: ['item-a'] })

    expect(result).toMatchObject({ processed: 0, unjudged: 1 })
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
    expect(submitNotice).not.toHaveBeenCalled()
  })

  it('stays silent for the low-tier boundary: strength 2 is still low', async () => {
    const submitNotice = vi.fn(accepted)
    const { service } = await harness({
      withModel: true,
      submitNotice,
      output: () => ({ ...modelOutput(), polarity: 'bullish', strength: 2 })
    })

    await service.scoreItems({ itemIds: ['item-a'] })

    expect(submitNotice).not.toHaveBeenCalled()
  })

  it('stays silent for a routine announcement', async () => {
    const submitNotice = vi.fn(accepted)
    const { service } = await harness({
      withModel: true,
      submitNotice,
      output: () => ({ ...modelOutput(), polarity: 'neutral', strength: 2, symbols: [] }),
      items: [item({ title: 'OKX to Perform Scheduled Maintenance on the RFQ System' })]
    })

    await service.scoreItems({ itemIds: ['item-a'] })

    expect(submitNotice).not.toHaveBeenCalled()
  })

  it('stays silent for a neutral story whose strength is high — importance is not direction', async () => {
    const submitNotice = vi.fn(accepted)
    const { service } = await harness({
      withModel: true,
      submitNotice,
      output: () => ({ ...modelOutput(), polarity: 'neutral', strength: 3, symbols: [] }),
      items: [item({ title: 'Exchange publishes its quarterly reserve attestation' })]
    })

    await service.scoreItems({ itemIds: ['item-a'] })

    expect(submitNotice).toHaveBeenCalledTimes(1)
  })

  it('a later rules pass neither re-judges nor rings again when a model judgment exists', async () => {
    const submitNotice = vi.fn(accepted)
    const { service, store } = await harness({ withModel: true, submitNotice })
    await service.scoreItems({ itemIds: ['item-a'] })
    expect(submitNotice).toHaveBeenCalledTimes(1)

    // 模型判定优先：第二次规则 pass 直接跳过（不写第二行、不改展示），更不会响第二声。
    const rulesPass = await harness({ withModel: false, submitNotice, store, now: '2026-10-24T13:05:00.000Z' })
    const result = await rulesPass.service.scoreItems({ itemIds: ['item-a'] })
    expect(result).toMatchObject({ processed: 0, rules: 0, skipped: 1 })
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:05:00.000Z')?.engine).toBe('model')

    expect(submitNotice).toHaveBeenCalledTimes(1)
  })

  it('stays silent for 50 backfilled stories that arrive without an arrival set', async () => {
    const submitNotice = vi.fn(accepted)
    const many = Array.from({ length: 50 }, (_, index) =>
      item({ itemId: `bulk-${index}`, title: `SEC approves ETF options ${index}`, publishedAt: `2026-10-24T${String(10 + (index % 10)).padStart(2, '0')}:00:00.000Z` })
    )
    const { service } = await harness({ withModel: true, submitNotice, items: many })

    const result = await service.scoreItems({ limit: 50 })

    expect(result.processed).toBe(50)
    expect(submitNotice).not.toHaveBeenCalled()
  })

  it('stays silent for the source’s first collection, even with 200 new items', async () => {
    // PRD §5 的原句判据：新源（库内 0 条）首采 200 条 → 0 条。建档不是「来了 200 条新闻」。
    const submitNotice = vi.fn(accepted)
    const many = Array.from({ length: 200 }, (_, index) =>
      item({ itemId: `first-${index}`, title: `SEC approves ETF options ${index}`, publishedAt: `2026-10-24T${String(10 + (index % 10)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}:00.000Z` })
    )
    const { service } = await harness({ withModel: true, submitNotice, items: many })

    const result = await service.scoreItems({ itemIds: many.map((entry) => (entry as { itemId: string }).itemId), suppressArrivalNotices: true })

    // 2026-12-13 起**没有任何额度**：一轮把这些全评完；**无论判了多少条，建档这一轮 0 通知**。
    expect(result.processed).toBe(200)
    expect(submitNotice).not.toHaveBeenCalled()
  })

  it('sends one notice per item — five non-low items in one round make five notices', async () => {
    // PRD §4：每条一弹、不合并。合并成「本轮 N 条」会让点开失去意义。
    const submitNotice = vi.fn(accepted)
    const five = Array.from({ length: 5 }, (_, index) =>
      item({ itemId: `round-${index}`, title: `SEC approves ETF options ${index}`, publishedAt: `2026-10-24T12:0${index}:00.000Z` })
    )
    const { service } = await harness({ withModel: true, submitNotice, items: five })

    await service.scoreItems({ itemIds: five.map((entry) => (entry as { itemId: string }).itemId) })

    expect(submitNotice).toHaveBeenCalledTimes(5)
    // 每条各一个去重键（按 itemId），所以平台那边不会把它们并成一条。
    const dedupeIds = submitNotice.mock.calls.map((call) => {
      const request = call[0] as NotificationSubmitRequest
      return request.dedupeVars.builder === 'template' ? request.dedupeVars.vars.itemId : undefined
    })
    expect(new Set(dedupeIds).size).toBe(5)
  })

  it('stays silent when the pass is a rebuild of history', async () => {
    const submitNotice = vi.fn(accepted)
    const { service } = await harness({ withModel: true, submitNotice })

    await service.scoreItems({ itemIds: ['item-a'], rebuild: true })

    expect(submitNotice).not.toHaveBeenCalled()
  })

  it('stays silent for a backlog built late: stories published two days ago ring zero times when judged now', async () => {
    // 2026-11-22 事故：归一化被行情源饿死 45 小时，恢复后把 11-20 的条目一次性补建并判定，
    // 每一条都被当成「刚到达」集中弹出。判定迟到不能把旧闻变成提醒（用户定的 6 小时窗口）。
    const submitNotice = vi.fn(accepted)
    const backlog = Array.from({ length: 10 }, (_, index) =>
      item({
        itemId: `backlog-${index}`,
        title: `Binance Futures ends last price protected period ${index}`,
        publishedAt: '2026-11-20T09:32:10.513Z'
      })
    )
    const { service } = await harness({
      withModel: true,
      submitNotice,
      items: backlog,
      now: '2026-11-21T20:49:29.982Z'
    })

    const result = await service.scoreItems({ itemIds: backlog.map((entry) => (entry as { itemId: string }).itemId) })

    // 判定照常写下来（列表要显示），只是不再弹桌面。
    expect(result.processed).toBe(10)
    expect(submitNotice).not.toHaveBeenCalled()
  })
})

describe('event-driven analysis trigger (2026-12-02)', () => {
  it('fires once, at the moment the first judgment is stored — no scan involved', async () => {
    // 用户原话：「不该 15 分钟一次扫描啊，应该有一条高重要性的就分析一次」。
    // 这条用例只调 scoreItems：扫描一次都没跑，触发照样发生。
    const { service } = await harness({ withModel: true, items: [item({ itemId: 'item-a' })] })
    // 模块级队列在用例之间是共享的：先清干净，否则上一条用例攒下的待冲条目会在挂上时一起冲出来。
    resetNewsSentimentAnalysisTrigger()
    const trigger = vi.fn(async () => {})
    await setNewsSentimentAnalysisTrigger(trigger)
    try {
      await service.scoreItems({})
      expect(trigger).toHaveBeenCalledTimes(1)
      expect(trigger.mock.calls.at(0)?.at(0)).toMatchObject({ itemId: 'item-a' })
    } finally {
      resetNewsSentimentAnalysisTrigger()
    }
  })

  it('does not fire again when the same story is re-judged', async () => {
    // 重新打分不是新事件：同一条新闻不该被再排一次（去重之外的第二道）。
    const { service } = await harness({ withModel: true, items: [item({ itemId: 'item-a' })] })
    resetNewsSentimentAnalysisTrigger()
    const trigger = vi.fn(async () => {})
    await setNewsSentimentAnalysisTrigger(trigger)
    try {
      await service.scoreItems({})
      await service.scoreItems({})
      expect(trigger).toHaveBeenCalledTimes(1)
    } finally {
      resetNewsSentimentAnalysisTrigger()
    }
  })

  it('never lets a failed enqueue turn a good judgment into a failed scoring run', async () => {
    // 排不上要留诊断（MI_ANALYSIS_NEWS_EVENT_ENQUEUE_FAILED），但不许把这一轮评分算失败。
    const { service, store } = await harness({ withModel: true, items: [item({ itemId: 'item-a' })] })
    resetNewsSentimentAnalysisTrigger()
    await setNewsSentimentAnalysisTrigger(async () => { throw new Error('enqueue-boom') })
    try {
      await expect(service.scoreItems({})).resolves.toMatchObject({ processed: 1 })
      expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')?.itemId).toBe('item-a')
    } finally {
      resetNewsSentimentAnalysisTrigger()
    }
  })
})

describe('未挂上的晚绑定不许静默', () => {
  it('logs MI_ANALYSIS_NEWS_EVENT_NOT_WIRED when nothing is wired', async () => {
    // 2026-12-02 事故：事件驱动没触发，日志里却一点痕迹都没有（连失败标记都命中 0），
    // 只能靠猜。空窗口现在必须留一条具名 warn，下一次重启就能直接读到它。
    const { service } = await harness({ withModel: true, items: [item({ itemId: 'item-a' })] })
    resetNewsSentimentAnalysisTrigger()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await service.scoreItems({})
      const logged = warn.mock.calls.map(call => String(call[0])).join('\n')
      expect(logged).toContain('MI_ANALYSIS_NEWS_EVENT_NOT_WIRED')
    } finally {
      warn.mockRestore()
    }
  })
})

describe('newsSentimentScoringService 四问链路（invokeText）', () => {
  type Answers = { facts?: string[]; direction?: string[]; mainstream?: string[]; strength?: string[]; reason?: string[]; title?: string[]; audience?: string[]; deepread?: string[]; strengthreason?: string[] }

  async function fieldHarness(options: {
    language: 'zh-CN' | 'en-US'
    answers?: Answers
    items?: unknown[]
    failCalls?: boolean
    /** 正文不可用（下载失败）：验「直接升级给申猴」那条路。 */
    bodyMissing?: boolean
  }) {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertDocument(options.bodyMissing === true
      ? {
          itemId: 'item-a',
          sourceId: 'coindesk-rss',
          url: 'https://www.coindesk.com/x',
          fetchedAt: '2026-10-24T12:05:00.000Z',
          bodyChars: 0,
          state: 'failed' as const,
          failureCode: 'fetch-failed:502'
        }
      : {
          itemId: 'item-a',
          sourceId: 'coindesk-rss',
          url: 'https://www.coindesk.com/x',
          fetchedAt: '2026-10-24T12:05:00.000Z',
          bodyText: BODY,
          bodyChars: BODY.length,
          state: 'available' as const
        })
    const { state, providerId, modelId } = readyProviders()
    const answers = options.answers ?? {}
    const asked: string[] = []
    const invokeText = vi.fn(async (request: { taskId: string; messages: readonly { content: string }[] }) => {
      const text = request.messages.map((message) => message.content).join('\n')
      // 受众问的题面（2026-12-09 改成「这群人叫什么」）：按题面里那句独有的话认，不用旧措辞。
      // 强度依据问（2026-12-11）的题面里也带 `strength:`，必须排在「理由」之前按它自己的题面认。
      const field = text.includes('而不是更高或更低一档')
        ? 'strengthreason'
        : text.includes('值得深读')
        ? 'deepread'
        : text.includes('这群人叫什么')
        ? 'audience'
        : text.includes('quotes:')
          ? 'facts'
          : text.includes('Answer with ONLY 是 or 否')
            ? 'mainstream'
            : text.includes('eventKind')
              ? 'direction'
              : text.includes('integer from 1 to 5')
                ? 'strength'
                : text.includes('strength:')
                  ? 'reason'
                  : 'title'
      asked.push(field)
      if (options.failCalls === true) {
        return { ok: false as const, errorCode: 'provider-error', httpStatus: 502, responseBodyPreview: 'bad gateway from model host', trace: { taskId: 't', durationMs: 1 } }
      }
      const replies = {
        // 事实问的合法答案：引句必须复述正文里的一句（子串校验），这里取正文开头一段。
        facts: answers.facts ?? [`facts: 交易所被盗，主流资产承压。\nquotes: ${BODY.slice(0, 40)}`],
        audience: answers.audience ?? ['做 ETH 合约的短线交易者'],
        deepread: answers.deepread ?? ['否'],
        strengthreason: answers.strengthreason ?? ['影响 BTC 现货 ETF 资金面'],
        direction: answers.direction ?? ['bearish | BTC,ETH | exploit'],
        mainstream: answers.mainstream ?? ['是'],
        strength: answers.strength ?? ['4'],
        reason: answers.reason ?? ['交易所被盗，主流资产承压'],
        title: answers.title ?? ['交易所被盗']
      } as const
      const answer = replies[field as keyof typeof replies]
      const index = asked.filter((entry) => entry === field).length - 1
      return {
        ok: true as const,
        text: answer[Math.min(index, answer.length - 1)] ?? '',
        providerId,
        modelId,
        trace: { taskId: 't', durationMs: 1 }
      }
    })
    const getAppLanguage = vi.fn(async () => options.language)
    const service = createNewsSentimentScoringService({
      pipeline: { listItems: () => (options.items ?? [item()]) as never[] },
      store,
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      getProviderState: async () => state,
      getModelDefaults: async () => ({
        assistantModelId: '',
        agentModelId: '',
        fastModelId: `${providerId}:${modelId}`,
        translationModelId: '',
        imageModelId: ''
      }),
      invoke: vi.fn() as unknown as NewsSentimentInvoke,
      invokeText: invokeText as never,
      getAppLanguage,
      now: () => '2026-10-24T13:00:00.000Z'
    })
    return { store, service, invokeText, asked, getAppLanguage, modelRef: `${providerId}:${modelId}` }
  }

  it('中文界面：四问四次调用，判定照写、理由是中文、语言快照落库、置信缺席', async () => {
    const { store, service, invokeText, asked, getAppLanguage } = await fieldHarness({ language: 'zh-CN' })
    const result = await service.scoreItems({})

    // 中文界面 7 次：事实 / 方向 / 主流资产 / 强度 / 结论 / 标题 / 受众（每问只问一次）。
    expect(result).toMatchObject({ processed: 1, unjudged: 0, modelCalls: 8 })
    expect(asked).toEqual(['facts', 'direction', 'mainstream', 'strength', 'reason', 'title', 'audience', 'deepread'])
    expect(invokeText).toHaveBeenCalledTimes(8)
    // 语言只读一次（评分那一刻），不在每问里各读一遍。
    expect(getAppLanguage).toHaveBeenCalledTimes(1)

    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(record).toMatchObject({
      polarity: 'bearish',
      strength: 4,
      eventKind: 'exploit',
      reasonText: '偏空：交易所被盗，主流资产承压',
      reasonState: 'done',
      titleZh: '交易所被盗',
      titleTranslationState: 'done',
      scoredLanguage: 'zh-CN',
      promptVersion: NEWS_SENTIMENT_FIELD_PROMPT_VERSION,
      engine: 'model'
    })
    // 用户 2026-12-08：问不到置信就是 NULL，绝不填 50/0——落库读回是缺席。
    expect(record?.confidence).toBeUndefined()
    // 受众标签与事实段：问了、答了，就必须落到库里（2026-12-09 事故：两条都在这一层被丢掉，
    // 库里 735 条 audience_tag 全空，日志里也看不出来）。
    expect(record?.audienceTag).toBe('做ETH合约的短线交易者')
    expect(record?.factState).toBe('done')
    expect(record?.factText).toContain('交易所被盗')
    expect(record?.entities?.map((entity) => entity.name)).toEqual(['BTC', 'ETH'])
    expect(record?.symbols).toEqual(['BTC', 'ETH'])
    // 有实体才有归并键（跨媒体归并靠它）。
    expect(record?.storyKey).toMatch(/^story:\d{4}-\d{2}-\d{2}:/)
  })

  it('事实句里出现正文没有的名字：名单落库、句子照写；受众原话也留一份', async () => {
    const { store, service } = await fieldHarness({
      language: 'zh-CN',
      answers: {
        facts: [`facts: 中国研究人员估计量子计算机可在21秒内破解比特币密钥。\nquotes: ${BODY.slice(0, 40)}`],
        audience: ['关注量子计算安全的长期持币者']
      }
    })
    await service.scoreItems({})
    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    // 判定 → 记录 → 库：这一层掉过东西（2026-12-09 事故），名单和原话都必须真落下去。
    expect(record?.factNamesUnverified).toEqual(['中国研究人员'])
    expect(record?.factText).toContain('21秒')
    expect(record?.audienceRaw).toBe('关注量子计算安全的长期持币者')
    expect(record?.audienceTag).toBe('关注量子计算安全')
  })

  it('英文界面：三次调用，整问跳过 Q4，标题标 not-needed、理由用英文', async () => {
    const { store, service, invokeText, asked } = await fieldHarness({
      language: 'en-US',
      answers: {
        reason: ['An exchange was drained and majors are selling off.'],
        title: ['这一问不该被问到']
      }
    })
    const result = await service.scoreItems({})

    // 英文界面整问跳过标题：事实 / 方向 / 主流资产 / 强度 / 结论 / 受众 = 6 次。
    expect(result).toMatchObject({ processed: 1, modelCalls: 7 })
    expect(asked).toEqual(['facts', 'direction', 'mainstream', 'strength', 'reason', 'audience', 'deepread'])
    expect(invokeText).toHaveBeenCalledTimes(7)
    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(record?.titleZh).toBeUndefined()
    expect(record?.titleTranslationState).toBe('not-needed')
    expect(record?.reasonText).toBe('bearish: An exchange was drained and majors are selling off.')
    expect(record?.scoredLanguage).toBe('en-US')
  })

  it('强度依据落库：只对要推送的条目问，答了就落进 strength_reason', async () => {
    const { store, service, invokeText } = await fieldHarness({
      language: 'zh-CN',
      answers: { deepread: ['是：牵涉 ETF 资金面'], strengthreason: ['影响 BTC 现货 ETF 资金面，未触及趋势'] }
    })
    await service.scoreItems({})
    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(record?.strengthReason).toBe('影响 BTC 现货 ETF 资金面')
    expect(invokeText).toHaveBeenCalledTimes(9)
  })

  it('正文不可用 → 不在本地评，记成 escalated:body-missing（不是 unscored）', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const { store, service, invokeText } = await fieldHarness({ language: 'zh-CN', bodyMissing: true })
      const result = await service.scoreItems({})

      expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
      // 落了一行待升级记录（独立表），触发侧才有地方读——只打日志不算「升级」。
      const pending = store.escalations.listPending(10)
      expect(pending).toHaveLength(1)
      expect(pending[0]).toMatchObject({ itemId: 'item-a', reason: 'body-missing', bodyState: 'failed', attempts: 1 })
      // 发布时刻一起写进去：升级后的时新窗要用它，不许拿升级时刻顶。
      expect(pending[0]?.publishedAt).toBe('2026-10-24T12:00:00.000Z')
      // 同一 item 再来一轮：仍是一行，attempts 加一，不新增、不重复入队。
      await service.scoreItems({})
      expect(store.escalations.count()).toBe(1)
      expect(store.escalations.listPending(10)[0]?.attempts).toBe(2)
      expect(result.escalated).toEqual({ 'body-missing': 1 })
      expect(result.unjudged ?? 0).toBe(0)
      expect(result.unscored['body-missing']).toBeUndefined()
      expect(invokeText).not.toHaveBeenCalled()
      const lines = info.mock.calls.map((entry) => String(entry[0]))
      const escalated = lines.find((line) => line.includes('mi.news-sentiment.scoring.escalated'))
      expect(escalated).toContain('"reason":"body-missing"')
      expect(escalated).toContain('"itemId":"item-a"')
    } finally {
      info.mockRestore()
    }
  })

  it('深读闸落库：是/否/答不出三态都进记录，答不出不判失败', async () => {
    const yes = await fieldHarness({ language: 'zh-CN', answers: { deepread: ['是：牵涉多方且后果不明朗'] } })
    await yes.service.scoreItems({})
    const yesRecord = yes.store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(yesRecord?.deepRead).toBe('yes')
    expect(yesRecord?.deepReadReason).toBe('牵涉多方且后果不明朗')

    const no = await fieldHarness({ language: 'zh-CN', answers: { deepread: ['否'] } })
    await no.service.scoreItems({})
    const noRecord = no.store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(noRecord?.deepRead).toBe('no')
    expect(noRecord?.deepReadReason).toBeUndefined()

    const unclear = await fieldHarness({ language: 'zh-CN', answers: { deepread: ['说不好'] } })
    const unclearResult = await unclear.service.scoreItems({})
    expect(unclearResult).toMatchObject({ processed: 1, unjudged: 0 })
    expect(unclear.store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')?.deepRead).toBe('unanswered')
  })

  it('结论分隔符在落库前统一成「方向：事实」（模型写逗号或竖线都收）', async () => {
    const { store, service } = await fieldHarness({
      language: 'zh-CN',
      answers: { reason: ['偏空，ETF 连续净流出'] }
    })
    await service.scoreItems({})
    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(record?.reasonText).toBe('偏空：ETF 连续净流出')
  })

  it('方向答不出来（只问一次）→ 整条未评分、不写半份记录、原因写 model-invalid-output', async () => {
    const { store, service, invokeText } = await fieldHarness({
      language: 'zh-CN',
      answers: { direction: ['sideways | BTC | other', 'neutral | BTC | other'] }
    })
    const result = await service.scoreItems({})

    expect(result).toMatchObject({ processed: 0, unjudged: 1, rules: 0 })
    expect(result.unscored['model-invalid-output']).toBe(1)
    // 不追问：事实 + 方向各一次就停（第二次那个"正确"答案没有被问过）。
    expect(invokeText).toHaveBeenCalledTimes(2)
    expect(store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')).toBeUndefined()
  })

  it('结论问不到（只问一次）→ 极性与强度照写、记具名失败码；判定不受拖累', async () => {
    const { store, service } = await fieldHarness({
      language: 'zh-CN',
      answers: { reason: ['', '偏空：这次不许被问到'] }
    })
    const result = await service.scoreItems({})

    expect(result).toMatchObject({ processed: 1 })
    const record = store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
    expect(record).toMatchObject({ polarity: 'bearish', strength: 4, reasonState: 'failed:model-invalid-output' })
    expect(record?.reasonText).toBeUndefined()
  })

  it('调用失败：整条未评分，日志带 HTTP 状态码与响应体前 200 字', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { service } = await fieldHarness({ language: 'zh-CN', failCalls: true })
      const result = await service.scoreItems({})
      expect(result).toMatchObject({ processed: 0, unjudged: 1 })
      const lines = warn.mock.calls.map((entry) => String(entry[0]))
      const failure = lines.find((line) => line.includes('mi.news-sentiment.scoring.failed'))
      expect(failure).toBeDefined()
      expect(failure).toContain('"httpStatus":502')
      expect(failure).toContain('bad gateway from model host')
      expect(failure).toContain('"host":"example.com"')
    } finally {
      warn.mockRestore()
    }
  })

  it('每条评分的日志都带受众状态：答了带前 20 字、空答写 empty（2026-12-09 事故复盘）', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const answered = await fieldHarness({ language: 'zh-CN' })
      await answered.service.scoreItems({})
      const answeredItems = info.mock.calls
        .map((entry) => String(entry[0]))
        .filter((line) => line.includes('"marker":"mi.news-sentiment.scoring.item"'))
      expect(answeredItems).toHaveLength(1)
      expect(answeredItems[0]).toContain('"audience":"answered:做ETH合约的短线交易者"')

      info.mockClear()
      // 受众那一问答了、但清洗后为空：判定照写，日志写 empty——不能与「没问」共用一个 NULL。
      const empty = await fieldHarness({ language: 'zh-CN', answers: { audience: ['   '] } })
      await empty.service.scoreItems({})
      const emptyLines = info.mock.calls.map((entry) => String(entry[0]))
      const emptyItem = emptyLines.find((line) => line.includes('"marker":"mi.news-sentiment.scoring.item"'))
      expect(emptyItem).toContain('"audience":"empty"')
      const record = empty.store.getLatestSentiment('item-a', '2026-10-24T13:00:00.000Z')
      expect(record?.audienceTag).toBeUndefined()
      expect(record?.polarity).toBe('bearish')
    } finally {
      info.mockRestore()
    }
  })

  it('旧结构通道不问受众：日志写 not-asked，与「答了为空」区分开', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const { service } = await harness({ withModel: true })
      await service.scoreItems({})
      const lines = info.mock.calls.map((entry) => String(entry[0]))
      const item = lines.find((line) => line.includes('"marker":"mi.news-sentiment.scoring.item"'))
      expect(item).toContain('"channel":"json"')
      expect(item).toContain('"audience":"not-asked"')
    } finally {
      info.mockRestore()
    }
  })

  it('模型连续不可用：轮数与首次失败时刻都记下来，恢复后清零（2026-12-11 静默 9 小时的缺口）', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    seedBodies(store, [item()])
    let ready = false
    const defaults = readyProviders()
    const service = createNewsSentimentScoringService({
      pipeline: { listItems: () => [item()] },
      store,
      settingsStore: createNewsSentimentSettingsStore(createInMemoryNewsSentimentSettingsStorage()),
      getProviderState: async () => ready ? defaults.state : createDefaultProviderState(),
      getModelDefaults: async () => ({
        assistantModelId: '',
        agentModelId: '',
        fastModelId: `${defaults.providerId}:${defaults.modelId}`,
        translationModelId: '',
        imageModelId: ''
      }),
      invoke: vi.fn(async () => ({
        ok: true as const,
        output: modelOutput(),
        providerId: defaults.providerId,
        modelId: defaults.modelId,
        trace: { taskId: 't', durationMs: 1 }
      })) as unknown as NewsSentimentInvoke,
      now: () => '2026-10-24T13:00:00.000Z'
    })

    const first = await service.scoreItems({})
    expect(first.model).toBe(0)
    expect(first.consecutiveUnavailableRounds).toBe(1)
    expect(first.unavailableSince).toBe('2026-10-24T13:00:00.000Z')
    await service.scoreItems({})
    const third = await service.scoreItems({})
    // 连续三轮全不可用：轮数累加、起点仍是第一次那一刻（不是最近一次）。
    expect(third.consecutiveUnavailableRounds).toBe(3)
    expect(third.unavailableSince).toBe('2026-10-24T13:00:00.000Z')

    // 落库：查询侧要读它来出「打分模型暂时不可用」那行，不许在组件里再算一遍。
    expect(store.modelHealth.read()).toMatchObject({ consecutiveUnavailableRounds: 3 })

    // 恢复：真评出来一条 → 清零，状态自己消失（没有按钮可点）。
    ready = true
    const recovered = await service.scoreItems({})
    expect(recovered.model).toBeGreaterThan(0)
    expect(recovered.consecutiveUnavailableRounds).toBe(0)
    expect(recovered.unavailableSince).toBeUndefined()
    // 恢复后持久状态也清零：列表那句自己消失。
    expect(store.modelHealth.read()?.consecutiveUnavailableRounds).toBe(0)
  })

  it('每轮结局有结构化日志；拼不出归并键写 story-key-missing:<原因>', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const { service } = await fieldHarness({
        language: 'zh-CN',
        answers: { direction: ['neutral | | other'] }
      })
      await service.scoreItems({})
      const lines = info.mock.calls.map((entry) => String(entry[0]))
      const round = lines.find((line) => line.includes('"marker":"mi.news-sentiment.scoring"'))
      expect(round).toBeDefined()
      expect(round).toContain('"channel":"field"')
      expect(round).toContain('"scored":1')
      const missing = lines.find((line) => line.includes('mi.news-sentiment.story-key-missing'))
      expect(missing).toContain('story-key-missing')
      expect(missing).toContain('no-entities')
    } finally {
      info.mockRestore()
    }
  })
})
