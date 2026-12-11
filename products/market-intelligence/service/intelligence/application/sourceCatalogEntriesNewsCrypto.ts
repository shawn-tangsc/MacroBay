/**
 * 目录条目：**新闻、交易所公告与监管文本**这一组（舆情与简报读的那批文本源）。
 *
 * 数据块顺序＝读者在设置页看到的顺序：币安公告／广场新闻／OKX 公告／媒体 RSS／监管 RSS。
 * 交易所状态、市场数据与其余「非文本」源在 `sourceCatalogEntriesExchangeMarket.ts`——拆出去是因为
 * 这个文件在本轮加源时超过了 500 行，按仓库规矩当场拆，不留到下一次。
 */
import type { IntelligenceSourceCatalogEntry } from '../schema/intelligenceSource'
import { exchangeMarketCatalogEntries } from './sourceCatalogEntriesExchangeMarket'
import { source } from './sourceCatalogEntryFactory'


const catalogEntries: IntelligenceSourceCatalogEntry[] = [
  source({
    sourceId: 'binance-announcements',
    displayName: 'Binance Announcements',
    displayNameZh: '币安公告',
    sourceGroup: 'exchange-announcement',
    adapterType: 'html-page-poller',
    category: 'exchange-announcement',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'binance-announcements-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'page-extract',
    eventFamily: 'mixed',
    supportedImpactScopes: ['symbol', 'exchange', 'watchlist', 'crypto-market'],
    adapterConfig: {
      pageUrl: 'https://www.binance.com/en/support/announcement',
      listQueryUrl: 'https://www.binance.com/bapi/apex/v1/public/apex/cms/article/list/query',
      pageSize: 20,
      language: 'en',
      // 列表接口返回全部历史；只收最近 7 天，避免首次接入回填几年公告。
      maxAgeDays: 7
    }
  }),
  source({
    sourceId: 'binance-api-updates',
    displayName: 'Binance API Updates',
    sourceGroup: 'exchange-announcement',
    adapterType: 'html-page-poller',
    category: 'exchange-announcement',
    defaultScopePolicy: 'active-position-priority',
    parserStrategy: 'binance-api-updates-v1',
    intelligenceLayer: 'asset',
    dataDomain: 'asset-market',
    reliabilityTier: 'page-extract',
    eventFamily: 'mixed',
    supportedImpactScopes: ['symbol', 'exchange', 'watchlist'],
    adapterConfig: {
      pageUrl: 'https://www.binance.com/en/support/announcement/api-updates',
      listQueryUrl: 'https://www.binance.com/bapi/apex/v1/public/apex/cms/article/list/query',
      catalogId: 51,
      pageSize: 20,
      language: 'en'
    }
  }),
  source({
    sourceId: 'binance-square-news',
    displayName: 'Binance Square news',
    displayNameZh: '币安广场',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'binance-square-news-v1',
    intelligenceLayer: 'industry',
    dataDomain: 'crypto-market',
    // 广场新闻流是币安自己的「Binance News」账号转述各家媒体的聚合稿，不是一手官方公告。
    reliabilityTier: 'aggregator',
    eventFamily: 'text-event',
    supportedImpactScopes: ['crypto-market', 'symbol'],
    readiness: 'live',
    readinessNote:
      '币安广场新闻流（Binance News）。按 balanced 档每 10 分钟一轮、每轮一页 20 条、只收最近 3 天；正文按帖子 id 取广场正文口。'
      + '这条接口是网页自己用的，没有公开文档与速率承诺，解析不出会整轮失败并进源健康。',
    adapterConfig: {
      listUrl: 'https://www.binance.com/bapi/composite/v4/friendly/pgc/feed/news/list',
      pageIndex: 1,
      pageSize: 20,
      // 首次接入只回填最近 3 天：广场是全天候快讯流，回填太多只会把舆情塞满旧闻。
      maxAgeDays: 3
    }
  }),
  source({
    sourceId: 'okx-latest-announcements',
    displayName: 'OKX Latest Announcements',
    displayNameZh: 'OKX 公告',
    sourceGroup: 'exchange-announcement',
    adapterType: 'html-page-poller',
    category: 'exchange-announcement',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'okx-announcements-v1',
    // No credential anywhere on this path: the help centre's own JSON endpoint is public, and the
    // reader only has to switch the source on. It is polled on the `balanced` preset (30 minutes)
    // exactly like Binance's announcements.
    readiness: 'live',
    readinessNote:
      'OKX 帮助中心官方公告接口（api/v5/support/announcements，无需凭据）。默认取“全部类型的最近公告”，每 30 分钟采集一次；发布时间采用 OKX 自身发布的 pTime。',
    adapterConfig: {
      pageUrl: 'https://www.okx.com/help/section/announcements-latest-announcements',
      listQueryUrl: 'https://www.okx.com/api/v5/support/announcements',
      page: 1
    }
  }),
  source({
    sourceId: 'okx-api-announcements',
    displayName: 'OKX API Announcements',
    sourceGroup: 'exchange-announcement',
    adapterType: 'html-page-poller',
    category: 'exchange-announcement',
    defaultScopePolicy: 'active-position-priority',
    parserStrategy: 'okx-announcements-v1',
    readiness: 'live',
    readinessNote:
      'OKX API 变更公告（annType=announcements-api，无需凭据）。每 30 分钟采集一次；接口返回的 URL/标题/pTime 直接落库，字段缺失或时间戳非法的条目会被丢弃。',
    adapterConfig: {
      pageUrl: 'https://www.okx.com/help/section/announcements-api',
      listQueryUrl: 'https://www.okx.com/api/v5/support/announcements',
      annType: 'announcements-api',
      page: 1
    }
  }),
  source({
    sourceId: 'coindesk-rss',
    displayName: 'CoinDesk RSS',
    sourceGroup: 'mainstream-news',
    adapterType: 'rss-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'rss-v1',
    adapterConfig: { feedUrl: 'https://www.coindesk.com/arc/outboundfeeds/rss/' }
  }),
  source({
    sourceId: 'thedefiant-rss',
    displayName: 'The Defiant RSS',
    sourceGroup: 'mainstream-news',
    adapterType: 'rss-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'rss-v1',
    // 2026-12-08 复测：`/feed` 301 到 `/api/feed`，最终 200 / 141.6 KB，RSS 2.0，100 条；
    // 采集写最终地址，少一跳重定向。
    adapterConfig: { feedUrl: 'https://thedefiant.io/api/feed' }
  }),
  source({
    sourceId: 'cryptobriefing-rss',
    displayName: 'Crypto Briefing RSS',
    sourceGroup: 'mainstream-news',
    adapterType: 'rss-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'rss-v1',
    // 2026-12-08 复测：HTTP 200 / 33.7 KB，RSS 2.0。
    adapterConfig: { feedUrl: 'https://cryptobriefing.com/feed/' }
  }),
  source({
    sourceId: 'panews-rss',
    displayName: 'PANews RSS',
    sourceGroup: 'mainstream-news',
    adapterType: 'rss-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'rss-v1',
    language: 'zh',
    // 2026-12-08 复测：`/zh/rss` 是订阅说明页（HTML），真 feed 是带参数的这条：
    // 200 / 154.8 KB，RSS 2.0，100 条，pubDate + link 齐。
    adapterConfig: { feedUrl: 'https://www.panewslab.com/rss.xml?lang=zh&type=NEWS' }
  }),
  source({
    sourceId: 'theblock-rss',
    displayName: 'The Block RSS',
    sourceGroup: 'mainstream-news',
    adapterType: 'rss-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'rss-v1',
    // 2026-12-08 复测：HTTP 200 / 33.1 KB，RSS 2.0，19 条，pubDate + link 齐。
    adapterConfig: { feedUrl: 'https://www.theblock.co/rss.xml' }
  }),
  source({
    sourceId: 'decrypt-rss',
    displayName: 'Decrypt RSS',
    sourceGroup: 'mainstream-news',
    adapterType: 'rss-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'rss-v1',
    // 2026-12-08 复测：HTTP 200 / 41.3 KB，36 条，pubDate + link 齐。
    adapterConfig: { feedUrl: 'https://decrypt.co/feed' }
  }),
  source({
    sourceId: 'cointelegraph-rss',
    displayName: 'Cointelegraph RSS',
    sourceGroup: 'mainstream-news',
    adapterType: 'rss-poller',
    category: 'mainstream-news',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'rss-v1',
    // 2026-12-08 复测：HTTP 200 / 52.8 KB，标准 RSS 2.0（item 带 pubDate 与链接）。
    adapterConfig: { feedUrl: 'https://cointelegraph.com/rss' }
  }),
  source({
    sourceId: 'ethereum-foundation-blog',
    displayName: 'Ethereum Foundation Blog',
    sourceGroup: 'official-source',
    adapterType: 'rss-poller',
    category: 'official-post',
    defaultCollectionPreset: 'manual',
    defaultScopePolicy: 'watchlist-priority',
    parserStrategy: 'rss-v1',
    adapterConfig: { feedUrl: 'https://blog.ethereum.org/feed.xml' }
  }),
  source({
    sourceId: 'sec-rss',
    displayName: 'SEC RSS',
    sourceGroup: 'macro-regulation',
    adapterType: 'rss-poller',
    category: 'regulation',
    defaultScopePolicy: 'all',
    parserStrategy: 'regulator-rss-v1',
    intelligenceLayer: 'industry',
    dataDomain: 'crypto-market',
    reliabilityTier: 'official',
    eventFamily: 'text-event',
    dynamicClassification: true,
    supportedImpactScopes: ['crypto-market', 'symbol'],
    adapterConfig: { feedUrl: 'https://www.sec.gov/news/pressreleases.rss' }
  }),
  source({
    sourceId: 'cftc-rss',
    displayName: 'CFTC RSS',
    sourceGroup: 'macro-regulation',
    adapterType: 'rss-poller',
    category: 'regulation',
    defaultScopePolicy: 'all',
    parserStrategy: 'regulator-rss-v1',
    intelligenceLayer: 'industry',
    dataDomain: 'crypto-market',
    reliabilityTier: 'official',
    eventFamily: 'text-event',
    dynamicClassification: true,
    supportedImpactScopes: ['crypto-market', 'symbol'],
    // `/PressRoom/PressReleases/index.xml` 不是 feed：它返回的是新闻稿列表页面（content-type 为
    // text/html，36KB 的 Drupal 页面），RSS 解析器一个条目都读不出来——CFTC 接进来以后一直没有产出就是这个。
    // 官方真正的新闻稿 RSS 在下面这个地址（10 条，含加密相关执法与规则公告）。
    adapterConfig: { feedUrl: 'https://www.cftc.gov/RSS/RSSGP/rssgp.xml' }
  }),
  source({
    sourceId: 'federal-reserve-rss',
    displayName: 'Federal Reserve RSS',
    sourceGroup: 'macro-regulation',
    adapterType: 'rss-poller',
    category: 'macro',
    defaultScopePolicy: 'all',
    parserStrategy: 'fed-rss-v1',
    intelligenceLayer: 'macro',
    dataDomain: 'macro',
    reliabilityTier: 'official',
    eventFamily: 'text-event',
    sourceKind: 'official-macro',
    applicabilityMode: 'global',
    focusMarkets: ['global-macro'],
    supportedImpactScopes: ['risk-assets', 'crypto-market', 'market-wide'],
    adapterConfig: { feedUrl: 'https://www.federalreserve.gov/feeds/press_all.xml' }
  }),

  // 交易所、系统状态与市场数据那一组（拆出去的文件，见文件头）。
  ...exchangeMarketCatalogEntries
]

export const newsCryptoCatalogEntries = Object.freeze(catalogEntries)
