/**
 * 目录条目：**交易所、系统状态与市场数据**这一组（`sourceGroup` 为 exchange-* / official-source 的
 * 公告以外的源）。从 `sourceCatalogEntriesNewsCrypto.ts` 拆出来的原因只有一个：那个文件超过 500 行，
 * 按仓库规矩当场拆，而不是等下一次再加一条。
 */
import type { IntelligenceSourceCatalogEntry } from '../schema/intelligenceSource'
import { source } from './sourceCatalogEntryFactory'

const catalogEntries: IntelligenceSourceCatalogEntry[] = [
  source({
    sourceId: 'kraken-system-status',
    displayName: 'Kraken SystemStatus',
    sourceGroup: 'exchange-status',
    adapterType: 'rest-api-poller',
    category: 'exchange-status',
    defaultCollectionPreset: 'frequent',
    defaultScopePolicy: 'active-position-priority',
    parserStrategy: 'kraken-system-status-v1',
    intelligenceLayer: 'exchange',
    dataDomain: 'asset-market',
    reliabilityTier: 'official',
    eventFamily: 'text-event',
    adapterConfig: { endpointUrl: 'https://status.kraken.com/api/v2/components.json' }
  }),
  source({
    sourceId: 'policy-path-market',
    displayName: 'Fed Decision Markets',
    sourceGroup: 'macro-regulation',
    adapterType: 'rest-api-poller',
    category: 'macro',
    // `manual` keeps the generic adapter runtime from arming a poller: the product's own ten-minute
    // job owns this source's cadence, and the profile's enable flag is what that job reads.
    defaultCollectionPreset: 'manual',
    defaultScopePolicy: 'all',
    supportsSentiment: false,
    authMode: 'none',
    supportsRunNow: false,
    parserStrategy: 'policy-path-market-v1',
    readiness: 'live',
    collectionOwner: 'product',
    readinessNote: '预测市场对下一次 FOMC 会议的隐含概率；由产品自己的采集作业每十分钟读一次，只存衍生读数。',
    adapterConfig: { endpointUrl: 'https://gamma-api.polymarket.com' }
  }),
  source({
    sourceId: 'twelve-data-market',
    displayName: 'Twelve Data (macro market)',
    sourceGroup: 'macro-regulation',
    adapterType: 'rest-api-poller',
    category: 'macro',
    defaultCollectionPreset: 'frequent',
    defaultScopePolicy: 'all',
    supportsSentiment: false,
    authMode: 'api-key',
    supportsRunNow: false,
    parserStrategy: 'twelve-data-time-series-v1',
    // Visible in providerRegistry as well: the agreement is what the registry guard test holds.
    // 用户 2026-11-11：它在看板供数（合成美元 DXY 兜底 + 黄金未收盘覆盖），注册表按事实写「可见 / 就绪」。
    visibility: 'visible',
    readiness: 'live',
    // The macro-market collector is a product job (market-intelligence.collect-macro-market); the
    // profile's enable flag is what that job reads, and the generic runtime never schedules it.
    collectionOwner: 'product',
    readinessNote: '美元（由 ICE 篮子合成）、黄金、离岸人民币与稳定币溢价；由产品自己的采集作业按额度取数。',
    adapterConfig: { endpointUrl: 'https://api.twelvedata.com/time_series', symbols: ['EUR/USD', 'USD/JPY', 'GBP/USD', 'USD/CAD', 'USD/SEK', 'USD/CHF', 'XAU/USD', 'USD/CNH', 'USDT/USD'], interval: '15min' }
  }),
  source({
    sourceId: 'realmarketapi-market',
    displayName: 'RealMarketAPI (DXY)',
    sourceGroup: 'macro-regulation',
    adapterType: 'rest-api-poller',
    category: 'macro',
    // `manual` is the one preset the generic adapter runtime cannot turn into a schedule: the
    // product's own five-minute job owns this source's cadence and budget, and there is no
    // `realmarketapi-dxy-v1` adapter for a generic collector to call. A `frequent` preset here would
    // quietly arm a three-minute unadapted poller beside the job that already collects DXY.
    defaultCollectionPreset: 'manual',
    defaultScopePolicy: 'all',
    supportsSentiment: false,
    authMode: 'api-key',
    supportsRunNow: false,
    parserStrategy: 'realmarketapi-dxy-v1',
    // `live` is what lets the reader store a key for this source at all.
    readiness: 'live',
    // Collection stays product-owned, exactly like the basket collector's: the product's own
    // `market-intelligence.collect-realmarketapi-dxy` job reads the profile's enable flag, there is no
    // generic `realmarketapi-dxy-v1` adapter, and the manual preset above keeps the generic runtime
    // from arming an unadapted poller beside the job that already collects DXY.
    collectionOwner: 'product',
    readinessNote: '真实 ICE 美元指数（DXY）；由产品自己的采集作业每 5 分钟取一次，未配置或数据失效时回退到 ICE 篮子合成值。',
    adapterConfig: {
      endpointUrl: 'https://api.realmarketapi.com/api/v1/price',
      symbolCode: 'DXY',
      timeFrames: ['M1', 'M5', 'M15', 'H1', 'H4', 'D1'],
      latestTimeFrame: 'M5',
      backfillTimeFrame: 'M15',
      backfillLimit: 100,
      seriesId: 'dxy-real'
    }
  }),
  source({
    sourceId: 'github-releases',
    displayName: 'GitHub Releases',
    sourceGroup: 'official-source',
    adapterType: 'rest-api-poller',
    category: 'official-post',
    defaultCollectionPreset: 'manual',
    defaultScopePolicy: 'all',
    supportsSentiment: false,
    // GitHub's public releases endpoint answers an anonymous request, so no key is *required*; a token
    // is optional and only raises the anonymous budget (60 requests/hour per IP) — which is why the
    // cadence stays `manual`: enabling the source does not arm a schedule, the reader presses 立即运行,
    // exactly like the Ethereum Foundation blog beside it.
    authMode: 'optional-api-key',
    parserStrategy: 'github-releases-v1',
    readiness: 'live',
    readinessNote:
      'GitHub 公开发布接口（无需凭据即可采集，匿名限流 60 次/小时；也可选填 token 提高额度）。手动采集，每次取最近 3 个 release；草稿与字段缺失/时间戳非法的条目会被丢弃。',
    adapterConfig: { endpointUrl: 'https://api.github.com/repos/ethereum/go-ethereum/releases', perPage: 3 }
  }),
  source({
    sourceId: 'fred',
    displayName: 'FRED (deprecated)',
    sourceGroup: 'macro-regulation',
    adapterType: 'rest-api-poller',
    category: 'macro',
    defaultCollectionPreset: 'manual',
    defaultScopePolicy: 'all',
    authMode: 'api-key',
    supportsRunNow: false,
    parserStrategy: 'fred-v1',
    readiness: 'planned',
    visibility: 'hidden',
    readinessNote: 'Deprecated. Use fred-rates-liquidity as the canonical FRED macro source.',
    adapterConfig: { endpointUrl: 'https://api.stlouisfed.org/fred/series/observations' }
  }),
  source({
    sourceId: 'cryptopanic',
    displayName: 'CryptoPanic',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    authMode: 'api-key',
    parserStrategy: 'cryptopanic-v1',
    readiness: 'planned',
    readinessNote: '需实现 CryptoPanic REST 解析与 API Key 采集。',
    adapterConfig: { endpointUrl: 'https://cryptopanic.com/api/v1/posts/' }
  }),
  source({
    sourceId: 'coinmarketcal',
    displayName: 'CoinMarketCal',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    category: 'mainstream-news',
    defaultCollectionPreset: 'manual',
    defaultScopePolicy: 'watchlist-priority',
    authMode: 'api-key',
    parserStrategy: 'coinmarketcal-v1',
    readiness: 'planned',
    // Superseded by the calendar feed of the same provider; providerRegistry hides it too.
    visibility: 'hidden',
    readinessNote: '需实现 CoinMarketCal REST 解析与 API Key 采集。',
    adapterConfig: { endpointUrl: 'https://developers.coinmarketcal.com/v1/events' }
  }),
  source({
    sourceId: 'coinbase-status',
    displayName: 'Coinbase Status',
    sourceGroup: 'exchange-status',
    adapterType: 'statuspage-poller',
    category: 'exchange-status',
    defaultCollectionPreset: 'frequent',
    defaultScopePolicy: 'active-position-priority',
    parserStrategy: 'statuspage-v1',
    intelligenceLayer: 'exchange',
    dataDomain: 'asset-market',
    reliabilityTier: 'official',
    eventFamily: 'text-event',
    adapterConfig: {
      summaryUrl: 'https://status.coinbase.com/api/v2/summary.json',
      incidentsUrl: 'https://status.coinbase.com/api/v2/incidents.json'
    }
  }),
  source({
    sourceId: 'kraken-status',
    displayName: 'Kraken Status',
    sourceGroup: 'exchange-status',
    adapterType: 'statuspage-poller',
    category: 'exchange-status',
    defaultCollectionPreset: 'frequent',
    defaultScopePolicy: 'active-position-priority',
    parserStrategy: 'statuspage-v1',
    intelligenceLayer: 'exchange',
    dataDomain: 'asset-market',
    reliabilityTier: 'official',
    eventFamily: 'text-event',
    adapterConfig: {
      summaryUrl: 'https://status.kraken.com/api/v2/summary.json',
      incidentsUrl: 'https://status.kraken.com/api/v2/incidents.json'
    }
  }),
  source({
    sourceId: 'solana-status',
    displayName: 'Solana Status',
    sourceGroup: 'exchange-status',
    adapterType: 'statuspage-poller',
    category: 'exchange-status',
    defaultCollectionPreset: 'frequent',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'statuspage-v1',
    intelligenceLayer: 'infrastructure',
    dataDomain: 'project',
    reliabilityTier: 'official',
    eventFamily: 'text-event',
    adapterConfig: {
      summaryUrl: 'https://status.solana.com/api/v2/summary.json',
      incidentsUrl: 'https://status.solana.com/api/v2/incidents.json'
    }
  }),
  source({
    sourceId: 'alternative-fear-greed',
    displayName: 'Fear & Greed Index',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'all',
    parserStrategy: 'alternative-fear-greed-v1',
    intelligenceLayer: 'industry',
    dataDomain: 'crypto-market',
    reliabilityTier: 'aggregator',
    eventFamily: 'metric-event',
    readiness: 'live',
    readinessNote: '首轮一次拉 365 天（日频），之后每轮仍取整段、按源日去重：同一天只有一条，来稿不旧于已存才覆盖。回填条目不进翻译与评估队列。',
    supportedImpactScopes: ['crypto-market'],
    adapterConfig: { endpointUrl: 'https://api.alternative.me/fng/?limit=365' }
  }),
  source({
    sourceId: 'defillama-stablecoins',
    displayName: 'DeFiLlama Stablecoins',
    sourceGroup: 'official-source',
    adapterType: 'rest-api-poller',
    category: 'official-post',
    defaultScopePolicy: 'all',
    parserStrategy: 'capital-conditions-stablecoins-v1',
    intelligenceLayer: 'industry',
    dataDomain: 'crypto-market',
    reliabilityTier: 'aggregator',
    eventFamily: 'metric-event',
    readiness: 'live',
    supportedImpactScopes: [],
    supportsSentiment: false,
    supportsReplay: false,
    adapterConfig: { endpointUrl: 'https://stablecoins.llama.fi/stablecoins' }
  }),
  source({
    sourceId: 'defillama-tvl',
    displayName: 'DeFiLlama TVL',
    sourceGroup: 'official-source',
    adapterType: 'rest-api-poller',
    category: 'official-post',
    defaultScopePolicy: 'all',
    parserStrategy: 'defillama-tvl-v1',
    intelligenceLayer: 'industry',
    dataDomain: 'crypto-market',
    reliabilityTier: 'aggregator',
    eventFamily: 'metric-event',
    readiness: 'live',
    supportedImpactScopes: ['crypto-market', 'sector'],
    adapterConfig: { endpointUrl: 'https://api.llama.fi/v2/chains' }
  }),
  source({
    sourceId: 'binance-spot-market',
    displayName: 'Binance Spot Market',
    sourceGroup: 'exchange-announcement',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'binance-spot-market-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'exchange-api',
    eventFamily: 'metric-event',
    readiness: 'live',
    readinessNote: '默认采集 ETHUSDT、BTCUSDT；可在来源配置中扩展 monitoredSymbols。',
    supportedImpactScopes: ['symbol', 'watchlist'],
    adapterConfig: {
      endpointUrl: 'https://api.binance.com/api/v3/ticker/24hr',
      symbolParam: 'symbol',
      symbols: ['ETHUSDT', 'BTCUSDT']
    }
  }),
  /* 合约多空比主源（2026-12-07）：币安公开接口、无密钥、**不计 0xRouter 额度**。
     与 0xRouter 那条同形：不排采集作业（`collection: 'none'`），按需读、按小时桶落库。
     备源 `0xrouter-futures-long-short-ratio` 只在它失败时回退，读者选择不变。 */
  source({
    sourceId: 'binance-futures-long-short-ratio',
    displayName: 'Binance futures long/short ratio',
    sourceGroup: 'exchange-announcement',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    parserStrategy: 'binance-long-short-ratio-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'exchange-api',
    readiness: 'live',
    readinessNote: '按需读币安三条公开多空比序列（7 天、1 小时一根）：全市场账户、大户账户、大户持仓。',
    collectionOwner: 'product',
    supportsRunNow: false,
    adapterConfig: { baseUrl: 'https://fapi.binance.com' }
  }),
  source({
    sourceId: 'binance-futures-positioning',
    displayName: 'Binance Futures Positioning',
    sourceGroup: 'exchange-announcement',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'binance-futures-positioning-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'exchange-api',
    eventFamily: 'metric-event',
    readiness: 'live',
    readinessNote: '默认采集 ETHUSDT、BTCUSDT 的资金费率与 15 分钟持仓名义额；可在来源配置中扩展 monitoredSymbols。',
    supportedImpactScopes: ['symbol', 'watchlist'],
    adapterConfig: {
      endpointUrl: 'https://fapi.binance.com/fapi/v1/fundingRate',
      symbolParam: 'symbol',
      symbols: ['ETHUSDT', 'BTCUSDT'],
      metricType: 'funding-rate',
      limit: 22
    }
  }),
  source({
    sourceId: 'deribit-options',
    displayName: 'Deribit Options',
    sourceGroup: 'exchange-announcement',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'deribit-options-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'exchange-api',
    eventFamily: 'metric-event',
    readiness: 'live',
    readinessNote: '代理可达时按一小时一轮采 BTC 期权链、算 30 天 25Δ 风险反转；直连不通，需要代理。',
    /* 采集归产品自有作业（`optionSkewRuntime`），没有通用「立即运行」入口：拨开开关的那一刻会先跑一轮，
       之后的节奏是 60 分钟。声明成 product 才能让跨表审计与 `provider.runNow: 'none'` 对上。 */
    collectionOwner: 'product',
    supportsRunNow: false,
    supportedImpactScopes: ['symbol', 'watchlist'],
    adapterConfig: { baseUrl: 'https://www.deribit.com/api/v2/public' }
  }),
  /* 合约拥挤度两源（2026-12-07）：只进图、不进六问快照，所以**没有采集作业**——
     读发生在看板要画的时候，由卡片自己的读取口发一次请求。
     `supportsRunNow: false` 与 provider 侧 `runNow: 'none'` 必须对上，否则跨表审计报 run-now-disagreement。
     未配置 0xRouter 时这两行整行不渲染，由 `futuresCrowdingRowState` 判，不在这里。 */
  source({
    sourceId: '0xrouter-futures-long-short-ratio',
    displayName: 'Futures long/short ratio',
    sourceGroup: 'aggregate-data-provider',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    parserStrategy: '0xrouter-long-short-ratio-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'aggregator',
    readiness: 'live',
    readinessNote: '按需读 Binance 单所的多空比三条序列（7 天、1 小时一根）；聚合值不可信，只取单所。',
    collectionOwner: 'product',
    supportsRunNow: false,
    /* 档位与金额都不折美元：量是 base 币，价格是报价币。 */
    adapterConfig: { baseUrl: 'https://0xrouter.app' }
  }),
  /* 驾驶舱读数三组（2026-12-08）：不排作业、按需读；读者侧不新增开关（复用合约拥挤度那格）。 */
  source({
    sourceId: '0xrouter-futures-liquidation-flow',
    displayName: 'Futures liquidation flow',
    sourceGroup: 'aggregate-data-provider',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    parserStrategy: '0xrouter-liquidation-flow-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'aggregator',
    readiness: 'live',
    readinessNote: '按需读多空爆仓额（1 小时桶）、最新爆仓单（最多 100 条）与最大痛点；单所 Binance。',
    collectionOwner: 'product',
    supportsRunNow: false,
    adapterConfig: { baseUrl: 'https://0xrouter.app' }
  }),
  source({
    sourceId: '0xrouter-futures-positioning-flows',
    displayName: 'Futures positioning flows',
    sourceGroup: 'aggregate-data-provider',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    parserStrategy: '0xrouter-positioning-flows-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'aggregator',
    readiness: 'live',
    readinessNote: '按需读净头寸、CVD、主动买卖额与跨所费率差；单所口径，聚合值不可信。',
    collectionOwner: 'product',
    supportsRunNow: false,
    adapterConfig: { baseUrl: 'https://0xrouter.app' }
  }),
  source({
    sourceId: '0xrouter-hyperliquid-whales',
    displayName: 'Hyperliquid whale positions',
    sourceGroup: 'aggregate-data-provider',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    parserStrategy: '0xrouter-hyperliquid-whales-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'aggregator',
    readiness: 'live',
    readinessNote: '链上公开样本，仅 Hyperliquid 一家；含开仓价、杠杆、强平价与方向。',
    collectionOwner: 'product',
    supportsRunNow: false,
    adapterConfig: { baseUrl: 'https://0xrouter.app' }
  }),
  source({
    sourceId: '0xrouter-futures-liquidation-map',
    displayName: 'Futures liquidation map (estimated)',
    sourceGroup: 'aggregate-data-provider',
    adapterType: 'rest-api-poller',
    category: 'exchange-announcement',
    parserStrategy: '0xrouter-liquidation-map-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'aggregator',
    readiness: 'live',
    /* 默认关（用户 2026-12-07）：这是**估算参考层**，不是事实层；读者要看得自己去开。 */
    defaultEnabled: false,
    readinessNote: '按需读 7 天清算地图里 Binance 那一项；这是模型估算，不是交易所强平数据，图上标「估算」。',
    collectionOwner: 'product',
    supportsRunNow: false,
    adapterConfig: { baseUrl: 'https://0xrouter.app' }
  })
]

export const exchangeMarketCatalogEntries = Object.freeze(catalogEntries)
