import { describe, expect, it } from 'vitest'

import type { IntelligenceItem } from '@capabilities/intelligence'
import { createAnalysisChangeResolverForProduct } from '@platform/desktop/main/analysisRunCapabilityWiring'
import { resolveItemDomain } from '@capabilities/shared-contracts'

type ResolverTestDeps = {
  pipeline: { listItems: () => readonly unknown[]; listRevisions: () => readonly unknown[] }
  readItem?: { read: (itemId: string) => unknown; invalidate?: () => void; indexedCount?: () => number }
  latestNewsSentiment?: (itemId: string, asOf: string) => unknown
  now: () => string
  log?: (entry: { level: string; message: string; metadata?: Record<string, unknown> }) => void
}

function createAnalysisChangeResolver(deps: ResolverTestDeps) {
  return createAnalysisChangeResolverForProduct({
    pipeline: deps.pipeline as never,
    ...(deps.readItem === undefined ? {} : { readItem: deps.readItem as never }),
    ...(deps.latestNewsSentiment === undefined ? {} : { latestNewsSentiment: deps.latestNewsSentiment as never }),
    now: deps.now,
    ...(deps.log === undefined ? {} : { log: deps.log as never }),
    resolveItemDomain,
    newsItemDomain: 'sentiment'
  })
}

/**
 * #11：市场状态 / 恐惧贪婪 / TVL 的卡片照常更新，但分析不触发，**连一条记录都不留**。
 *
 * 这一组钉的是「**不许静默**」：一条情报进来，解析器必须给三选一的**明确**答案——
 * ① 进分析（给出 `AnalysisChange`）；② 决定不分析，并**说出理由码**；③ 还没有判定（新闻判定未到）。
 * 第四条路 `return undefined`（什么都没有）就是这次要消灭的那条：读者、日志、账本三处都看不出它来过。
 *
 * 为什么在解析器这一层钉：它是条目进入分析的唯一闸口，`dataDomain` 的词表（`IntelligenceDataDomain`：
 * macro / crypto-market / asset-market / exchange / project）与分析域的词表（`AnalysisDomain`：
 * macro / capital / sentiment / funding / cross-asset）**不是同一套**，两张表之间没有映射时，
 * 旧代码直接 `return`——静默就发生在这里。
 */
const itemOf = (sourceId: string, dataDomain: string | undefined) => ({
  itemId: 'mi-item-1',
  sourceId,
  title: '读数变化',
  summary: '读数变化',
  detectedAt: '2026-11-30T08:00:00.000Z',
  publishedAt: '2026-11-30T08:00:00.000Z',
  sourceTrust: 'high',
  ...(dataDomain === undefined ? {} : { processingLabelsJson: JSON.stringify({ dataDomain }) })
})

const resolverFor = (item: ReturnType<typeof itemOf>, log?: (entry: { level: string; message: string; metadata?: Record<string, unknown> }) => void) =>
  createAnalysisChangeResolver({
    pipeline: { listItems: () => [item], listRevisions: () => [] } as never,
    now: () => '2026-11-30T09:00:00.000Z',
    ...(log === undefined ? {} : { log })
  })

describe('#11 条目进分析：只许三种明确结局，不许静默', () => {
  // 三个模块在情报侧的身份（`defillama-tvl` 是 TVL 的采集源；另两个按模块名与领域给）。
  const identities = [
    { name: '市场状态', sourceId: 'market-state-metrics', dataDomain: 'crypto-market' },
    { name: '恐惧贪婪', sourceId: 'alternative-me-fear-greed', dataDomain: 'asset-market' },
    { name: 'TVL', sourceId: 'defillama-tvl', dataDomain: 'crypto-market' }
  ] as const

  for (const identity of identities) {
    it(`${identity.name}：解析器必须给出明确结局，不许什么都不返回`, async () => {
      const logged: { level: string; message: string; metadata?: Record<string, unknown> }[] = []
      const resolution = await resolverFor(itemOf(identity.sourceId, identity.dataDomain), entry => { logged.push(entry) })({ changeId: 'mi-item-1' })
      // 旧代码这里是 `undefined`——三种结局之外的第四条路，就是「连记录都不留」。
      expect(resolution).toBeDefined()
      // 这一档目前不按条目分析（自动条目触发已按用户口径下线），所以正确结局是「明确拒绝 + 说出理由」。
      expect(resolution).toMatchObject({ state: 'undecidable' })
      if (resolution?.state !== 'undecidable') return
      // 理由码是闭集里的串，不是一句话；日志里带着它，出问题能查。
      expect(resolution.reasonCode).toBe('item-domain-unmapped')
      expect(logged.some(entry => entry.metadata?.reasonCode === 'item-domain-unmapped')).toBe(true)
      expect(logged.some(entry => entry.metadata?.dataDomain === identity.dataDomain)).toBe(true)
    })
  }

  it('认得出域的条目照旧进分析（拒绝那条不能被写成「所有条目都不分析」）', async () => {
    const resolution = await resolverFor(itemOf('narwhal-economic-data', 'macro'))({ changeId: 'mi-item-1' })
    expect(resolution).toMatchObject({ state: 'change' })
    if (resolution?.state !== 'change') return
    expect(resolution.change.domain).toBe('macro')
  })

  it('找不到这条情报是另一件事：它没有「被拒绝」，所以不留拒绝记录', async () => {
    const logged: unknown[] = []
    const empty = createAnalysisChangeResolver({
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      now: () => '2026-11-30T09:00:00.000Z',
      log: entry => { logged.push(entry) }
    })
    const resolution = await empty({ changeId: 'mi-missing' })
    expect(resolution).toMatchObject({ state: 'not-an-item' })
    expect(logged).toEqual([])
  })
})

describe('按条解读：新闻条目的域由「意图 + 新闻来源」决定，不由 dataDomain 猜（2026-12-02）', () => {
  // 线上那次：右键「AI 分析」每次都报「这条的内部状态对不上」。这条新闻的数据域登记为
  // `crypto-market`，不在五个分析域里，`resolveItemDomain` 只能明确拒绝——准入（有判定 + 有
  // 发布时间）已经放行，建组却建不出来，两处判据互相打架。
  const binance = itemOf('binance-square-news', 'crypto-market')

  it('意图是 news：新闻来源归到 sentiment 域，建得出 sentiment 组', async () => {
    const resolution = await resolverFor(binance)({ changeId: 'mi-item-1' }, 'news')
    expect(resolution).toMatchObject({ state: 'change' })
    if (resolution.state !== 'change') return
    // 域选错会被 `interpretationKindForGroup` 判成 market 线，整条解读就换个产品走了。
    expect(resolution.change.domain).toBe('sentiment')
    expect(resolution.change.groupType).toBe('sentiment')
  })

  it('默认意图（市场线）下同一条新闻仍然明确拒绝：域映射表没被放宽', async () => {
    // 这张表是「crypto-market 不许被硬塞进某个域」的守卫，把新闻映射写进去等于给市场状态、
    // TVL 一起开一个合法入口。
    const resolution = await resolverFor(binance)({ changeId: 'mi-item-1' })
    expect(resolution).toMatchObject({ state: 'undecidable', reasonCode: 'item-domain-unmapped' })
  })

  it('意图是 news 也只放行新闻来源：非新闻的 crypto-market 条目仍被拒', async () => {
    const resolution = await resolverFor(itemOf('coingecko-market', 'crypto-market'))({ changeId: 'mi-item-1' }, 'news')
    expect(resolution).toMatchObject({ state: 'undecidable', reasonCode: 'item-domain-unmapped' })
  })
})

describe('条目取值只认持久化读口：内存 Map 不是判据（架构师 2026-12-02 审）', () => {
  /**
   * 线上那次：重启后没被重新采集的新闻，库里在、内存里没有。手动按条解读按内存取条目，
   * 于是「条目找不到」→ 建组失败 → 读者看到「这条新闻的引用建不出来」。
   */
  // 生产里喂进来的是完整的 `IntelligenceItem`（读口的用例逐字段钉住字段集）；这里只关心
  // 解析器用到的五项，其余字段与断言无关。
  const persisted = { ...itemOf('binance-square-news', 'crypto-market'), itemId: 'item-persisted' } as unknown as IntelligenceItem

  it('内存里没有、持久化读口有 → 照样建得出 change，且字段逐项来自那一条', async () => {
    const resolution = await createAnalysisChangeResolver({
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      readItem: { read: (itemId: string) => itemId === persisted.itemId ? { state: 'found' as const, item: persisted } : { state: 'not-found' as const }, invalidate: () => undefined, indexedCount: () => 1 },
      now: () => '2026-11-30T09:00:00.000Z'
    })({ changeId: persisted.itemId }, 'news')
    expect(resolution).toMatchObject({ state: 'change' })
    if (resolution.state !== 'change') return
    // 字段完整性：`resolveChange` 用到的五项必须来自那一条，缺一项就会静默降级。
    expect(resolution.change.subject).toBe(persisted.title)
    expect(resolution.change.observedAt).toBe(persisted.detectedAt)
    expect(resolution.change.sourceKind).toBe('official')
    expect(resolution.change.domain).toBe('sentiment')
  })

  it('同一条在内存里与在库里必须产出同一个 changeHash（两个事件组＝两条解读）', async () => {
    // 没有装配读口＝headless/用例的回落路径；生产一定装配读口。
    const fromMemory = await createAnalysisChangeResolver({
      pipeline: { listItems: () => [persisted], listRevisions: () => [] } as never,
      now: () => '2026-11-30T09:00:00.000Z'
    })({ changeId: persisted.itemId }, 'news')
    const fromStore = await createAnalysisChangeResolver({
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      readItem: { read: (itemId: string) => itemId === persisted.itemId ? { state: 'found' as const, item: persisted } : { state: 'not-found' as const }, invalidate: () => undefined, indexedCount: () => 1 },
      now: () => '2026-11-30T09:00:00.000Z'
    })({ changeId: persisted.itemId }, 'news')
    expect(fromMemory.state).toBe('change')
    expect(fromStore.state).toBe('change')
    if (fromMemory.state !== 'change' || fromStore.state !== 'change') return
    expect(fromStore.change.nextHash).toBe(fromMemory.change.nextHash)
  })

  it('标题没落库时明说「没有记录」，不拼一个空标题去建组', async () => {
    const resolution = await createAnalysisChangeResolver({
      pipeline: { listItems: () => [], listRevisions: () => [] } as never,
      readItem: { read: () => ({ state: 'title-not-recorded' as const, item: { ...persisted, title: '' } }), invalidate: () => undefined, indexedCount: () => 1 },
      now: () => '2026-11-30T09:00:00.000Z'
    })({ changeId: persisted.itemId }, 'news')
    expect(resolution).toMatchObject({ state: 'item-title-missing' })
  })
})

describe('域映射只有一处：两张词表之间的翻译写在这里', () => {
  it('分析域原样通过', () => {
    for (const domain of ['macro', 'capital', 'sentiment', 'funding', 'cross-asset'] as const) {
      expect(resolveItemDomain(domain, 'anything')).toEqual({ ok: true, domain })
    }
  })

  it('情报侧词表不是分析域：映不上就明确拒绝，不猜成某个域', () => {
    for (const dataDomain of ['crypto-market', 'asset-market', 'exchange', 'project']) {
      const resolution = resolveItemDomain(dataDomain, 'coindesk-rss')
      // 猜成 sentiment 正是 11-18 那条静默丢弃的起点；猜成别的域会产出「看起来对」的错分析。
      expect(resolution).toEqual({ ok: false, reasonCode: 'item-domain-unmapped', dataDomain })
    }
  })

  it('没有标签时按来源 id 的既有口径兜（资金面那条路径不动）', () => {
    expect(resolveItemDomain(undefined, 'binance-funding-rate')).toEqual({ ok: true, domain: 'funding' })
    expect(resolveItemDomain(undefined, 'capital-stablecoin')).toEqual({ ok: true, domain: 'capital' })
    expect(resolveItemDomain(undefined, 'defillama-tvl')).toEqual({ ok: false, reasonCode: 'item-domain-unmapped', dataDomain: undefined })
  })
})
