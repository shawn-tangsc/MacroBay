import { describe, expect, it } from 'vitest'

import { allSources } from '@capabilities/data-sources'

/**
 * `purposes` 是唯一声明，`panels` 由它派生——所以**派生结果必须与改前逐源完全一致**。
 *
 * 这份对照是 2026-11-10 在 `purposes` 落地前从 `providerRegistry.ts` 逐源抄下来的：6 个源同时供给
 * 看板与经济日历、12 个只供给看板、21 个今天不上任何面板。它不是「重跑一遍看是否稳定」，而是
 * **一次固定下来的改前事实**：派生一旦让某个源凭空多出 `dashboard`，读者就会在没被要求的情况下
 * 在看板上看到它，那是可见行为变化而不是重构。
 */
/**
 * **2026-11-22 的一处有意的改动**：`deribit-options` 从 `[]` 变成 `['dashboard']`。用户要求在
 * 「采集与数据」里看到合并卡这一格（两行源），它因此成为看板面板源；分析快照不读它（`optional`
 * 分组只是满足「面板源必须在 agent 里」这条判据）。
 *
 * **2026-11-17 的一处有意的改动**：`0xrouter-aggregate-provider` 从 `[]` 变成 `['dashboard']`。
 * 这不是派生漂移，是用户要求（「旧源给我加回来，互相补充，新的覆盖旧的」）——它重新声明
 * `etf-net-flow` 作 CryptoETF 的备源，因此出现在看板的 ETF 那一格。除此之外逐源一字不动。
 */
describe('the derived panels match what the registry declared before purposes existed', () => {
  it('keeps every source on exactly the same panels, neither added nor removed', () => {
    expect(allSources().map((source) => [source.sourceId, source.panels])).toEqual([
    ['macro-calendar-fed', ['dashboard', 'economic-calendar']],
    ['federal-reserve-rss', []],
    ['macro-calendar-bea', ['dashboard', 'economic-calendar']],
    ['bea-economic-series', []],
    ['macro-calendar-bls', ['dashboard', 'economic-calendar']],
    ['bls-economic-series', []],
    ['policy-path-market', ['dashboard']],
    ['fred-rates-liquidity', ['dashboard']],
    ['fred', []],
    // 2026-12-13 `200bcdbfb` 点亮财政部每日报表（TGA 日频进资金面卡）：readiness 由 planned 转 live、
    // purposes 加 dashboard。这是有意的可见变化，不是派生漂移。
    ['treasury-fiscal-data', ['dashboard']],
    ['sec-rss', ['dashboard']],
    ['cftc-rss', []],
    ['binance-announcements', ['dashboard']],
    ['binance-api-updates', []],
    // 2026-11-28 用户拍板：币安广场新闻流只进舆情（purposes: ['sentiment']），不上任何看板面板。
    ['binance-square-news', []],
    ['binance-spot-market', []],
    ['binance-futures-positioning', ['dashboard']],
    ['binance-futures-long-short-ratio', ['dashboard']],
    ['okx-latest-announcements', ['dashboard']],
    ['okx-api-announcements', []],
    ['coingecko-market', []],
    ['defillama-stablecoins', ['dashboard']],
    ['defillama-tvl', []],
    ['cryptoetf-etf-flows', ['dashboard']],
    ['alternative-fear-greed', ['dashboard']],
    // 2026-11-22 用户要求：合并卡的右半（BTC 期权偏斜）真的在看板上，所以它成为看板面板源
    // （此前待接入期是 `[]`）。这一条是有意的可见变化，不是派生漂移。
    ['deribit-options', ['dashboard']],
    ['coindesk-rss', ['dashboard']],
    // 2026-12-08：Cointelegraph 免费 RSS 接进新闻（#111）；purposes 与 CoinDesk 同档。
    // 2026-12-08：#111 的六个免费 RSS，顺序与 provider 表一致。
    ['thedefiant-rss', ['dashboard']],
    ['cryptobriefing-rss', ['dashboard']],
    ['panews-rss', ['dashboard']],
    ['theblock-rss', ['dashboard']],
    ['decrypt-rss', ['dashboard']],
    ['cointelegraph-rss', ['dashboard']],
    ['ethereum-foundation-blog', []],
    ['cryptopanic', []],
    ['coinmarketcal', []],
    ['macro-calendar-coinmarketcal', []],
    /* 0xRouter 三路日历源 2026-11-15 恢复为读者可配置的补充源：只供日历面板，不进看板。
       它们在 provider 的 sources 里排在 ETF 那条之前，所以快照也在这里。 */
    ['macro-calendar-0xrouter-economic-data', ['economic-calendar']],
    ['macro-calendar-0xrouter-financial-events', ['economic-calendar']],
    ['macro-calendar-0xrouter-central-bank-activities', ['economic-calendar']],
    ['0xrouter-aggregate-provider', ['dashboard']],
    /* 2026-12-07：合约拥挤度两条，只进看板（只进图、不进六问快照），按需读、没有采集作业。 */
    ['0xrouter-futures-long-short-ratio', ['dashboard']],
    ['0xrouter-futures-liquidation-map', ['dashboard']],
    ['0xrouter-futures-liquidation-flow', ['dashboard']],
    ['0xrouter-futures-positioning-flows', ['dashboard']],
    ['0xrouter-hyperliquid-whales', ['dashboard']],
    /* Narwhal 三条日历源已进注册表（另一条线），快照按它在 provider 顺序里的位置登记。 */
    ['macro-calendar-narwhal-economic-data', ['dashboard', 'economic-calendar']],
    ['macro-calendar-narwhal-financial-events', ['dashboard', 'economic-calendar']],
    ['macro-calendar-narwhal-central-bank-activities', ['dashboard', 'economic-calendar']],
    ['macro-calendar-narwhal-holidays', ['economic-calendar']],
    ['realmarketapi-market', ['dashboard']],
    ['twelve-data-market', ['dashboard']],
    ['coinbase-status', []],
    ['kraken-status', []],
    ['kraken-system-status', []],
    ['solana-status', []],
    ['github-releases', []],
    ])
  })

  it('maps only dashboard and calendar to a panel, never the three consumer purposes', () => {
    // briefing / sentiment / analysis 是消费线，没有「面板」这一层；若映射成面板，源会凭空出现在看板上。
    const consumers = ['briefing', 'sentiment', 'analysis']
    const withOnlyConsumers = allSources().filter((source) =>
      (source.purposes ?? []).length > 0 && (source.purposes ?? []).every((purpose) => consumers.includes(purpose)))
    for (const source of withOnlyConsumers) expect(source.panels).toEqual([])
  })

  // 产品口径（`c3-source-purposes-2026-11-10.md` 定稿）：**读者今天能开的源**要么供给至少一个模块，
  // 要么明确标成维护/备用。两者都没有 = 漏填，或者该下线——不许默默留一个空数组。
  //
  // 还没接上的源（`planned` / `fixture-ready`）与被藏起来的源（`hidden` / `pending`）不在此列：
  // 它们今天根本不产出，`visibility`/`readiness` 已经把「为什么是空」说清楚了，再要一个标记是重复。
  // 方向二（与上一条成对，**对所有源无差别判**）：标记说的是「今天没有读者可见消费」，
  // 与这个源此刻可不可见、可不可采**无关**。所以带标记的源只许声明 `analysis`
  // （它不驱动任何读者可见内容），不许出现 dashboard / calendar / briefing / sentiment。
  //
  // 只判可见源是不够的：一个今天的 `pending` 源日后被点亮、顺手加了 `dashboard`，
  // 没有任何东西会红——标记就退化成注释了，而防这件事正是它存在的理由。
  it('never lets a maintenance-marked source claim a reader-visible purpose', () => {
    const readerVisible: readonly string[] = ['dashboard', 'calendar', 'briefing', 'sentiment']
    const offenders = allSources()
      .filter((source) => source.maintenanceOnly === true)
      .filter((source) => (source.purposes ?? []).some((purpose) => readerVisible.includes(purpose)))
      .map((source) => source.sourceId)
    expect(offenders).toEqual([])
  })

  it('gives every live, visible source either a purpose or the maintenance marker', () => {
    const undefended = allSources()
      .filter((source) => source.readiness === 'live' && source.visibility === 'visible')
      .filter((source) => (source.purposes ?? []).length === 0 && source.maintenanceOnly !== true)
      .map((source) => source.sourceId)
    expect(undefended).toEqual([])
  })
})
