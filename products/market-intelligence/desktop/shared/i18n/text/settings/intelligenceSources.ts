/* 只搬位置，不改句子：本条文案归这个文件独占，改之前先看清它属于哪条线。 */
export const intelligenceSourcesText = {
  'zh-CN': {
  syncRun: {
    title: '运行日志',
    window: { '24h': '近 24 小时', '7d': '近 7 天', all: '全部（含每日汇总）' },
    outcome: { any: '全部结果', succeeded: '成功', failed: '失败', running: '进行中' },
    columns: { time: '时间', task: '任务', source: '来源', action: '动作', outcome: '结果', analysis: '分析结果', duration: '耗时', detail: '说明' },
    actions: { collect: '定时采集', refresh: '手动运行', analysis: '分析', configure: '配置变更', test: '测试连接', import: '导入文件', other: '其他' },
    outcomes: { succeeded: '成功', failed: '失败', cancelled: '已取消', running: '进行中' },
    /**
     * The analysis side of a task row.
     *
     * 任务成功 ≠ 分析成功：分析任务会以 completed 收尾，而分析本身可能被拒绝发布。所以这一列
     * 单列、不合并；"没成"沿用产品既有的"未发布"说法，不另造一套词。
     */
    analysis: {
      states: {
        succeeded: '已发布',
        failed: '未发布',
        'invalid-output': '未发布',
        cancelled: '已取消',
        running: '进行中',
        queued: '排队中',
        stale: '已过期',
        superseded: '已被取代'
      },
      notApplicable: '—',
      notApplicableHint: '这个任务不产生分析记录',
      unlinked: '关联没记录',
      unlinkedHint: '这条任务找不到对应的分析记录；分析侧的关联回写还没到',
      unavailable: '分析结果没拿到',
      unavailableHint: '这条运行记录没有带上分析结果，重试后仍如此请报错',
      reasonFallback: '这次分析没有发布',
      open: '查看这次分析',
      close: '收起这次分析',
      recordTitle: '分析记录',
      fields: { runId: '记录号', started: '开始', completed: '结束', model: '模型', reason: '原因', code: '错误码', detailCode: '细分码' },
      notRecorded: '没有记录'
    },
    /**
     * 通知按 id 找一条记录。找不到时要说出来，而且不能把它说成"这条分析就是没生成"——那两件事
     * 对读者完全不同。
     */
    focus: {
      missing: '没找到这条记录',
      missingHint: '它可能比这一页能读到的最近 500 条运行更早（更早的只保留每日汇总），或者这条链接不是本机生成的。'
    },
    /**
     * Failure codes reach this table as the first hyphenated token of a job's error text. A
     * reader sees the sentence; the code itself stays in the element's title, never on screen.
     */
    failureCodes: {
      'analysis-timeout': '分析超时，模型没有在限定时间内返回',
      'analysis-invalid-job-payload': '分析任务的参数不完整',
      'analysis-invalid-job-result': '分析任务返回的结果不合规',
      'analysis-invalid-request': '这次分析请求不合法',
      'analysis-already-available': '已有可用分析，本次跳过',
      'analysis-not-eligible': '这条内容不满足分析条件',
      'analysis-summary-not-found': '找不到对应的分析结论',
      'analysis-event-group-not-found': '找不到对应的事件分组',
      'analysis-follow-up-unavailable': '追问分析暂时不可用',
      'daily-briefing-document-too-large': '日报内容超出长度上限',
      'daily-briefing-model-half-bound': '日报没有可用的模型',
      'platform-transport-unavailable': '平台的出网组件不可用，请检查代理设置',
      'provider-disabled': '这个数据源已停用',
      'parser-output-empty': '采集到了内容，但解析结果为空',
      'credential-missing': '还没有配置 API Key',
      'credential-not-configured': '还没有配置凭据',
      'credential-invalid': 'API Key 被数据源拒绝',
      'rate-limited': '被数据源限流，稍后会自动重试',
      'request-timeout': '请求超时，稍后会自动重试',
      'transport-unavailable': '网络不可达，请检查代理设置',
      'response-unavailable': '数据源没有返回内容',
      'response-shape-invalid': '数据源返回的结构和预期不一样',
      'plan-restricted': '当前套餐不允许访问这个接口',
      /* 额度用尽 ≠ 套餐不含：这是这个月没了、下个月会回来。**不写恢复时间**——我们不知道它何时恢复。 */
      'credits-exhausted': '本月额度已用尽',
      'invalid-json': '数据源返回的内容不是合法 JSON',
      cancelled: '已取消',
      'handler-error': '任务执行报错'
    },
    failureUnknown: '任务执行失败，稍后会自动重试',
    failureCodeHint: '错误码：{code}',
    tasks: {
      'market-intelligence.collectSource': '情报源采集',
      'market-intelligence.refreshMacroCalendar': '官方日历排期',
      'market-intelligence.refreshMacroCalendar.manual.macro-calendar-fed': '官方日历排期（手动）',
      'market-intelligence.refreshMacroCalendar.manual.macro-calendar-bea': '官方日历排期（手动）',
      'market-intelligence.refreshBeaOfficialReleases': 'BEA 官方发布值',
      'market-intelligence.syncBlsScheduleAndValues': 'BLS 日程与数值',
      'market-intelligence.refreshMarketCalendar.economic-data': '市场日历 · 经济数据',
      'market-intelligence.refreshMarketCalendar.financial-events': '市场日历 · 金融事件',
      'market-intelligence.refreshMarketCalendar.central-bank-activities': '市场日历 · 央行活动',
      'market-intelligence.collect-macro-market': '宏观行情',
      'market-intelligence.collect-cross-asset-index': '纳指指数',
      'market-intelligence.collect-realmarketapi-dxy': '美元指数',
      'market-intelligence.collect-policy-path': 'Fed 决议盘口',
      'market-intelligence.runMarketAnalysis': 'AI 分析',
      'market-intelligence.freezeMarketAnalysisSnapshot': '分析快照',
      'market-intelligence.dailyBriefing': '每日简报',
      'market-intelligence.translateItems': '翻译任务',
      'market-intelligence.scoreNewsSentiment': '舆情评分',
      'market-intelligence.enrichNewsDocuments': '舆情正文',
      'market-intelligence.normalizeRawRecords': '原始记录归一',
      'market-intelligence.assessChangedItems': '变更判定',
      'market-intelligence.groupMarketAnalysisChange': '变更分组',
      'market-intelligence.recoverMarketAnalysisRuns': '分析恢复',
      'market-intelligence.analysisSessionSlots': '分析盘口',
      'market-intelligence.verifyMarketAnalysisPredictions': '预测校验',
      'market-intelligence.refreshSentimentAggregates': '舆情汇总',
      'market-intelligence.retain-market-history': '历史保留'
    },
    joiner: ' · ',
    loading: '正在读取…',
    exportCsv: '复制 CSV',
    exported: '已复制到剪贴板',
    exportFailed: '无法写入剪贴板，请重试',
    allTasks: '全部任务',
    allSourcesNote: '—',
    noSourceHint: '该任务不直接读取某个来源：它读已存记录，或一次读全部来源',
    infoAria: '运行记录这一块的说明',
    allSources: '全部来源',
    sourceFilterNone: '无来源',
    truncatedNotice: '已取回最近 {count} 条，本窗口还有更多',
    exportTruncated: '已导出最近 {count} 条；本窗口还有更多没有导出',
    showing: '显示 {shown} 条，共 {total} 条',
    retention: '明细保留 30 天，更早的只留每日汇总',
    page: '第 {page} / {pages} 页', previous: '上一页', next: '下一页',
    csvHeader: ['时间', '任务', '来源', '动作', '结果', '耗时(ms)', '失败码', '关联号', '说明', '总数', '成功', '失败', '跳过'],
    // 每批自己的结论：这一行跑了几条、成了几条。没有计数时整格不写，写 0 会变成另一件事。
    counts: '{total} 条中成功 {succeeded}',
    countsFailed: '失败 {failed}',
    countsReasons: '失败 {failed}（{reasons}）',
    countsSkipped: '跳过 {skipped}',
    countsSeparator: '、',
    oldRecordNote: '旧记录，没有条数',
    // 按平台真实闭集建，一条码一句：多一句就是一条永远不出现的文案，少一句读者看到空白。
    resultReasons: {
      'model.timeout': '这次超时了，没在时限内跑完',
      'model.rate-limited': '模型服务正在限流，这批没跑成',
      'model.not-configured': '还没有可用的模型，去「设置 → 模型服务」配一个',
      'model.output-invalid': '模型这次的返回不合格式，这批没有采用',
      'translation.undetermined': '这次没能判断原因',
      // 跳过不是失败：这句话里不许出现「失败」，否则和计数里的「跳过 N 条」自相矛盾。
      'translation.auto-off': '自动翻译关着，这批没翻'
    },
    // 分布需要短标签：上面那几句是「读给一个人听」的句子，塞进括号会读成半句话。
    // 键与 `resultReasons` 必须一一对应（有用例断言两表键集相等，防一边加一边漏）。
    resultReasonTags: {
      'model.timeout': '超时',
      'model.rate-limited': '限流',
      'model.not-configured': '模型没配好',
      'model.output-invalid': '输出不合法',
      'translation.undetermined': '原因不明',
      'translation.auto-off': '自动翻译关着'
    },
    resultReasonUnknown: '这次没能判断原因',
    aggregates: {
      title: '每日汇总',
      note: '每日汇总只记一天一个任务的运行次数与失败次数（按 UTC 日界），不记原因与耗时；最多显示最近 60 条（日 × 任务）。',
      columns: { day: '日期（UTC）', task: '任务', runs: '次数', failures: '失败' },
      empty: '还没有可显示的汇总——明细保留 30 天，更早的日期才会折成每日汇总。',
      unavailable: {
        'memory-store-has-no-aggregates': '这台机器现在不保存每日汇总，所以更早的日子看不到。',
        'aggregates-unavailable': '每日汇总暂时读不到，稍后再看。'
      }
    }
  },

  sourceCategories: { macro: '宏观', crypto: '加密市场', aggregate: '聚合数据供应商', system: '系统与状态' },
  /** 来源列表的条件行（C5）：胶囊说「值 · 还剩 N」，清空按钮一个词。 */
  /** 每个源一句人话（分组副标题与详情页标题下一行）。键形 settings.intelligenceSources.sourceSummary.<sourceId>。 */
  sourceSummary: {
    '0xrouter-aggregate-provider': '三项市场日历共用的接入凭据',
    'alternative-fear-greed': '恐惧与贪婪指数的当前读数',
    'bea-economic-series': '美国经济分析局的 GDP 与 PCE',
    'binance-announcements': '币安公告：上币、下架与规则变更',
    'binance-api-updates': '维护备用，暂不向读者提供内容',
    'binance-square-news': '币安广场新闻流（Binance News）：加密与宏观快讯；读者会在舆情里看到它的条目',
    'binance-futures-positioning': '永续合约的持仓名义额与资金费率',
    '0xrouter-futures-long-short-ratio': '币安单所的多空比三条序列（大户持仓、大户账户、全市场账户），近 7 天',
    'binance-futures-long-short-ratio': '币安直连的多空比三条序列（大户持仓、大户账户、全市场账户），近 7 天；免费、不计 0xRouter 额度',
    '0xrouter-futures-liquidation-map': '按价格档估算的清算密集区，近 7 天；模型估算，不是交易所强平数据',
    '0xrouter-futures-liquidation-flow': '多空爆仓额（1 小时桶）、最新爆仓单（最多 100 条）与最大痛点；单所 Binance，标「据 0xRouter」',
    '0xrouter-futures-positioning-flows': '净头寸、CVD、主动买卖额与跨所费率差；单所口径，聚合不可信',
    '0xrouter-hyperliquid-whales': '链上大户仓位样本，仅 Hyperliquid 一家；含开仓价、杠杆、方向与规模',
    'binance-spot-market': 'BTC 与 ETH 的现货报价与成交额',
    'bls-economic-series': '美国劳工统计局的经济指标数值',
    'cftc-rss': 'CFTC 新闻稿：执法、规则与员工咨询；读者会在舆情里看到它的条目',
    'coinbase-status': '维护备用，暂不向读者提供内容',
    'cointelegraph-rss': 'Cointelegraph 的加密新闻标题与摘要',
    'theblock-rss': 'The Block 的加密新闻标题与摘要',
    'thedefiant-rss': 'The Defiant 的加密新闻标题与摘要',
    'cryptobriefing-rss': 'Crypto Briefing 的加密新闻标题与摘要',
    'panews-rss': 'PANews 的中文加密新闻标题与摘要',
    'decrypt-rss': 'Decrypt 的加密新闻标题与摘要',
    'coindesk-rss': 'CoinDesk 的加密新闻标题与摘要',
    'coingecko-market': '加密总市值、成交额与 BTC 占比',
    'coinmarketcal': '加密事件条目，按币种与日期',
    'cryptoetf-etf-flows': 'BTC、ETH 现货 ETF 的每日净流入',
    'cryptopanic': '加密新闻聚合，按币种归类',
    'defillama-stablecoins': '稳定币总供给及其近期变化',
    'defillama-tvl': '各链锁仓总值及其近期变化',
    'deribit-options': 'Deribit 期权的隐含波动率偏斜；默认一小时一轮，需要代理',
    'ethereum-foundation-blog': '维护备用，暂不向读者提供内容',
    'federal-reserve-rss': '美联储声明与主席讲话的官方原文；读者会在舆情里看到它的条目',
    'fred': '旧版指标采集，已被利率与流动性取代',
    'fred-rates-liquidity': '美债收益率与通胀预期的日收盘',
    'github-releases': '维护备用，暂不向读者提供内容',
    'kraken-status': '维护备用，暂不向读者提供内容',
    'kraken-system-status': '维护备用，暂不向读者提供内容',
    'macro-calendar-0xrouter-economic-data': '市场来源的经济指标日程；可选补充源，启用后才会定时采集',
    'macro-calendar-0xrouter-financial-events': '市场来源的金融事件日程；可选补充源，启用后才会定时采集',
    'macro-calendar-0xrouter-central-bank-activities': '市场来源的央行活动日程；可选补充源，启用后才会定时采集',
    'macro-calendar-narwhal-central-bank-activities': '央行会议与公开活动的日程',
    'macro-calendar-narwhal-economic-data': '经济指标的发布日程与市场预期',
    'macro-calendar-narwhal-financial-events': '金融事件的发生日程与时间点',
    'macro-calendar-narwhal-holidays': '美股与主要交易所的休市、提前收盘与延后开市',
    'macro-calendar-bea': '美国经济分析局的官方发布日程',
    'macro-calendar-bls': '美国劳工统计局的官方发布日程',
    'macro-calendar-coinmarketcal': '加密活动与代币事件的日程',
    'macro-calendar-fed': '美联储会议与讲话的官方时间表',
    'okx-api-announcements': 'OKX 接口变更：停机、字段与限额',
    'okx-latest-announcements': 'OKX 最新公告：上币、下架与规则变更',
    'policy-path-market': '下一次议息的隐含概率，加息与降息对比',
    'realmarketapi-market': '美元指数的现价与短线变化',
    'sec-rss': '美国证监会新闻稿：执法与规则提案',
    'solana-status': '维护备用，暂不向读者提供内容',
    'treasury-fiscal-data': '美国财政部账户的每日余额',
    'twelve-data-market': '美元与黄金的报价',
  },
  sourceNames: {
    'macro-calendar-fed': '美联储官方日程', 'federal-reserve-rss': '美联储新闻稿',
    'macro-calendar-bea': 'BEA 官方发布', 'bea-economic-series': 'BEA 经济数据',
    'macro-calendar-bls': 'BLS 官方日程', 'bls-economic-series': 'BLS 经济数据',
    /* 采集与数据 → 日历那三张卡读的是这张表，缺了就直接印源 id（2026-11-13 读者看到的就是这个）。 */
    'macro-calendar-0xrouter-economic-data': '市场日历 · 经济数据',
    'macro-calendar-0xrouter-financial-events': '市场日历 · 金融事件',
    'macro-calendar-0xrouter-central-bank-activities': '市场日历 · 央行活动',
    'macro-calendar-narwhal-economic-data': 'Narwhal 经济数据',
    'macro-calendar-narwhal-financial-events': 'Narwhal 金融事件',
    'macro-calendar-narwhal-central-bank-activities': 'Narwhal 央行活动',
    'macro-calendar-narwhal-holidays': 'Narwhal 休市日历',
    'fred-rates-liquidity': '美债利率与流动性', fred: 'FRED（已弃用）',
    'treasury-fiscal-data': '财政部财政数据', 'sec-rss': 'SEC 监管公告', 'cftc-rss': 'CFTC 监管公告',
    'binance-announcements': '币安公告', 'binance-api-updates': '币安 API 更新',
    'binance-spot-market': '币安现货行情', 'binance-futures-positioning': '币安合约持仓',
    '0xrouter-futures-long-short-ratio': '合约多空比（0xRouter·备源）',
    'binance-futures-long-short-ratio': '合约多空比（币安）',
    '0xrouter-futures-liquidation-map': '合约清算地图（0xRouter，估算）',
    '0xrouter-futures-liquidation-flow': '合约爆仓流（0xRouter）',
    '0xrouter-futures-positioning-flows': '合约仓位与量能流（0xRouter）',
    '0xrouter-hyperliquid-whales': '链上大户仓位（Hyperliquid）',
    'okx-latest-announcements': 'OKX 最新公告',
    'okx-api-announcements': 'OKX API 公告', 'coingecko-market': 'CoinGecko 行情',
    'defillama-stablecoins': 'DeFiLlama 稳定币', 'defillama-tvl': 'DeFiLlama TVL', 'deribit-options': 'Deribit 期权',
    'alternative-fear-greed': '恐惧与贪婪指数', 'coindesk-rss': 'CoinDesk 新闻',
    'ethereum-foundation-blog': '以太坊基金会博客', cryptopanic: 'CryptoPanic 新闻',
    coinmarketcal: 'CoinMarketCal 新闻（旧）', 'macro-calendar-coinmarketcal': 'CoinMarketCal 事件日历',
    'cryptoetf-etf-flows': 'CryptoETF ETF 净流入',
    '0xrouter-aggregate-provider': '0xRouter 接入凭据',
    'realmarketapi-market': 'RealMarketAPI 美元指数', 'twelve-data-market': 'Twelve Data 宏观行情',
    'policy-path-market': 'FOMC 决议市场',
    'coinbase-status': 'Coinbase 运行状态', 'kraken-status': 'Kraken 运行状态',
    'kraken-system-status': 'Kraken 系统状态', 'solana-status': 'Solana 运行状态',
    'github-releases': 'GitHub 版本发布'
  },
  providerNames: {
    fed: '美联储', bea: '美国经济分析局', bls: '美国劳工统计局', fred: 'FRED', 'policy-path': 'Polymarket',
    treasury: '美国财政部', sec: '美国证监会', cftc: '美国商品期货交易委员会',
    binance: '币安', okx: 'OKX', coingecko: 'CoinGecko', defillama: 'DeFiLlama',
    'alternative-me': 'Alternative.me', coindesk: 'CoinDesk', 'ethereum-foundation': '以太坊基金会', deribit: 'Deribit',
    cryptopanic: 'CryptoPanic', coinmarketcal: 'CoinMarketCal', '0xrouter': '0xRouter', narwhal: 'Narwhal', cryptoetf: 'CryptoETF',
    realmarketapi: 'RealMarketAPI', 'twelve-data': 'Twelve Data', coinbase: 'Coinbase',
    kraken: 'Kraken', solana: 'Solana', github: 'GitHub'
  },
  readinessLabels: { live: '可用', 'fixture-ready': '测试数据', planned: '未接入' },

  /* 页签名只改这两个词（用户 2026-11-10）：`all` = 情报源、`dashboard` = 业务设置；
     **值 `'all'` / `'dashboard'` 不动**——默认筛选、入口传参、用例都靠它们。 */
  sourceFilters: { all: '情报源', calendar: '日历', dashboard: '业务设置', sentiment: '舆情', pending: '待接入', advanced: '高级', other: '其他' },
  sourceFilterLabel: '来源筛选',
  /* C5 列表形态：看板那一档自动平铺，这两句给读屏播报用。 */
  sourceListModes: { grouped: '分组', tiles: '平铺' },
  sourceBadges: { pending: '待接入', advanced: '高级', agent: '解读员', panel: '面板', calendar: '日历', proxy: '需要代理' },
  /* 数据源列表里跟在源名后的黄色小标签：这一个源的接口在境内要经代理才通。
     与 `sourceBadges.proxy`（读者没配代理时的提示）不同，它**常显**，回答「哪些源需要 VPN」。 */
  proxyTag: 'VPN',
  proxyNotice: {
    title: '这个来源要走本地代理才能连',
    failedTitle: '连接失败：请先打开本地代理，再回来重试。',
    // 读者配的是代理，不是 本地代理：整页只写「本地代理」（已配好却仍连不上时不让他去「打开代理」，
    // 而是查地址/端口/代理是否在跑）。
    configuredFailedTitle: '代理没通：这次没连上',
    configuredFailedBody: '检查代理地址与端口是否正确、代理程序是否正在运行，然后回来重试。',
    body: '去「设置 → 基础设置 → 代理模式」选「自定义代理」，填入本地地址（例如 http://127.0.0.1:7888），保存后回来重试。',
    action: '去设置代理',
    configuredFailedAction: '检查代理地址'
  },
  agentNames: { crypto: '数字货币', stocks: '股票', futures: '期货' },
  panelNames: { dashboard: '看板', 'economic-calendar': '日历' },
  toggleSource: { enable: '启用 {name}', disable: '停用 {name}' },
  /* 源那一行行尾那颗展开按钮：两个字，不是说明。 */
  advancedToggle: '高级',
  credentialsRequired: '需要 API Key',
  providerNotices: {
    privateDataSource: '私有数据源：注册账号后需向开发者申请 API Key。',
  },
  website: '官网',
  signup: '注册 / 获取 Key',
  testConnection: '测试连接',
  /* 每一行源自己的连通性测试（读者 2026-11-12：每个已经接了的源都要有一个测试按钮）。
     短词：行很窄，句子留给页头的整组测试。 */
  rowTest: '测试',
  rowTesting: '测试中…',
  rowTestOk: '通',
  rowTestFailed: '不通',
  rowTestUnsupported: '不支持',
  jobRegistered: '已注册自动任务',
  jobNotRegistered: '未注册自动任务',
  /* 被同一次采集覆盖的源：说清它没有自己的任务，而不是「没注册」（用户 2026-11-13、产品 §7.1b）。 */
  coveredBySameCollection: '由同一次采集覆盖',
  connectionSucceeded: '连接已验证。',
  connectionFailed: '无法验证连接，请重试。',
  connectionUnsupported: '该来源由本地同步任务采集，不支持连接测试。',
  apiKey: { label: 'API Key', reveal: '显示密钥', hide: '隐藏密钥', save: '保存并验证', emptyHint: '输入 API Key 后保存。', savedHint: '已保存；输入新的 Key 可替换。', revealFailed: '无法读取完整 Key，请重启应用后重试。' },
  calendarSources: {
    title: '宏观日历', official: '官方采集', market: '市场日历', pending: '待接入', hint: '在宏观日历中管理',
    feeds: {
      'macro-calendar-fed': 'Federal Reserve Board (Fed)',
      'macro-calendar-bea': '美国经济分析局（BEA）',
      'macro-calendar-bls': '美国劳工统计局（BLS）',
      'macro-calendar-narwhal-economic-data': 'Narwhal 经济数据',
      'macro-calendar-narwhal-financial-events': 'Narwhal 金融事件',
      'macro-calendar-narwhal-central-bank-activities': 'Narwhal 央行活动',
      'macro-calendar-narwhal-holidays': 'Narwhal 休市日历',
      'macro-calendar-coinmarketcal': 'CoinMarketCal'
    }
  },
  title: '情报源',
  loading: '加载中…',
  saving: '保存中…',
  saved: '已保存',
  disabledSaved: '已停用',
  enabledManualHint: '已启用。手动模式不会自动采集，请点击「立即运行」。',
  enabledAutoCollectQueued: '已启用，首次采集已自动排队。',
  loadFailed: '加载失败，请重试。',
  saveFailed: '保存失败，请重试。',
  /** 写失败提示条上那颗动作：重跑刚才那次写，不是整页重读。 */
  saveFailureRetry: '重试',
  runFailed: '立即运行失败，请重试。',
  runQueued: '采集任务已提交，正在等待结果…',
  runSucceeded: '采集成功。',
  testFailed: '凭证测试失败，请重试。',
  replayFailed: '重放请求失败，请重试。',
  focusGroups: {
    globalMacro: '宏观与监管',
    digitalAssets: '加密市场',
    aggregateProviders: '聚合数据供应商',
    multiMarketDynamic: '多市场 / 动态识别',
    plannedMarkets: '规划中市场',
    pending: '待接入',
    macroCalendar: '宏观日历'
  },
  groups: {
    'exchange-announcement': '交易所公告',
    'exchange-status': '交易所与基础设施状态',
    'official-source': '官方来源',
    'mainstream-news': '主流新闻',
    'macro-regulation': '宏观与监管'
  },
  layers: {
    macro: '宏观情报',
    industry: '行业情报',
    asset: '资产微观',
    exchange: '交易所',
    project: '项目',
    infrastructure: '基础设施'
  },
  readiness: {
    title: '实现状态',
    layer: '情报层级',
    status: '采集状态',
    plannedHint: '该来源尚未接入采集适配器，启用后也无法立即运行；下方说明列出了待实现项。',
    fixtureReadyHint: '该来源仅支持 fixture 重放验证，不能启用生产采集、定时任务或立即运行。',
    statuses: {
      live: '可采集',
      'fixture-ready': 'Fixture 可验证',
      planned: '待实现'
    }
  },
  sources: {
    'binance-announcements': 'Binance 公告',
    'binance-api-updates': 'Binance API 更新',
    'binance-spot-market': 'Binance 现货行情',
    'binance-futures-positioning': 'Binance 合约持仓',
    '0xrouter-futures-long-short-ratio': '合约多空比（0xRouter·备源）',
    '0xrouter-futures-liquidation-map': '合约清算地图（0xRouter，估算）',
    '0xrouter-futures-liquidation-flow': '合约爆仓流（0xRouter）',
    '0xrouter-futures-positioning-flows': '合约仓位与量能流（0xRouter）',
    '0xrouter-hyperliquid-whales': '链上大户仓位（Hyperliquid）',
    'okx-latest-announcements': 'OKX 最新公告',
    'okx-api-announcements': 'OKX API 公告',
    'coindesk-rss': 'CoinDesk RSS',
    cryptopanic: 'CryptoPanic',
    coinmarketcal: 'CoinMarketCal',
    'coingecko-market': 'CoinGecko 市场',
    'ethereum-foundation-blog': 'Ethereum Foundation 博客',
    'github-releases': 'GitHub Releases',
    'sec-rss': 'SEC RSS',
    'cftc-rss': 'CFTC RSS',
    'federal-reserve-rss': 'Federal Reserve RSS',
    'bls-economic-series': 'BLS 宏观指标',
    'bea-economic-series': 'BEA 宏观指标',
    'fred-rates-liquidity': 'FRED 利率与流动性',
    'realmarketapi-market': 'RealMarketAPI',
    'treasury-fiscal-data': '美国财政部数据',
    fred: 'FRED',
    'alternative-fear-greed': '恐惧与贪婪指数',
    'defillama-stablecoins': 'DeFiLlama 稳定币',
    'defillama-tvl': 'DeFiLlama TVL',
    'kraken-system-status': 'Kraken SystemStatus',
    'coinbase-status': 'Coinbase Status',
    'kraken-status': 'Kraken Status',
    'solana-status': 'Solana Status'
  },
  adapters: {
    'html-page-poller': 'HTML 页面轮询',
    'rss-poller': 'RSS 轮询',
    'rest-api-poller': 'REST API 轮询',
    'statuspage-poller': 'Statuspage 轮询',
    'websocket-stream-consumer': 'WebSocket 流消费'
  },
  status: {
    applied: '已应用',
    notApplied: '未应用'
  },
  executionModes: {
    polling: '轮询',
    websocket: 'WebSocket'
  },
  header: {
    runNow: '立即运行',
    refreshHealth: '刷新健康状态',
    replay: '重放窗口',
    adapter: '适配器',
    executionMode: '执行模式'
  },
  collectionPolicy: {
    title: '采集策略',
    collectionPreset: '采集预设',
    /* 窄格短标（产品 2026-11-12）：读者判的是「多久采一次」，「预设」是内部说法。 */
    frequency: '频率',
    /* 产品自有采集的源：节奏由产品作业定，只写事实、不画控件（用户 2026-11-12）。 */
    builtinCadence: '内置频率',
    builtinCadenceNote: '这个源的采集节奏由产品内置，不能在这里调整。',
    builtinCadenceNoteAria: '内置频率说明',
    manualPresetNote: '手动模式启用后不会自动采集，需点击「立即运行」。',
    manualPresetNoteAria: '采集预设说明',
    plannedNotConfigurable: '该来源尚未实现，暂不可启用或配置采集策略。',
    /* 那颗 ⓘ 的读屏名：取不到与尚未接入共用同一颗（句子不同）。 */
    notConfigurableAria: '这一行不能修改的说明',
    productOwnedNote: '该来源由产品自己的采集作业负责，启用状态由该来源那一行末尾的开关控制；采集预设不适用于它。',
    /* 按需读的源（`collection: 'none'`，例如 0xRouter 的多空比与清算地图）：画像时才去拉，
       所以第二行只写这一句，不出现「频率/采集」这类字眼（用户 2026-12-07）。 */
    onDemandNote: '画图时才读取，不需要设置采集节奏。',
    productOwnedNoteAria: '采集策略说明',
    /* 收起态头行那枚短标：只说这组现在不能改，不搬展开区那句原因。 */
    stoppedBadge: '暂不可改',
    presets: {
      manual: '手动',
      balanced: '均衡',
      frequent: '高频'
    },
    /**
     * 频率那一行只有一颗 ⓘ，浮层**固定 4 条**（界面设计 2026-11-13 v4）：
     * ① 当前值（**只有这一条随状态变**，8 种状态各一条键，不拼字符串）
     * ② 三档在各采集器上的实际间隔（数字式一行）
     * ③ 「下次」是推算、不是承诺
     * ④ 两条边界：手动没有下次；排期读不到就说读不到，不写 0、不写从未
     * 需要第 5 条时先压 ②，不许动 `popoverLimitsGuard`。
     */
    durationMinutes: '{count} 分钟',
    durationHours: '{count} 小时',
    /* ① 的 8 种状态。状态句只用 `·` 接在间隔后面，不起新行。 */
    readoutNextAt: '间隔 {interval} · 约 {time}',
    readoutRunning: '间隔 {interval} · 正在采集',
    readoutNotStarted: '间隔 {interval} · 尚未开始',
    readoutNextUnreadable: '间隔 {interval} · 下次读不到',
    readoutManual: '手动：不自动采集',
    readoutDisabled: '未启用，不采集',
    readoutUnscheduled: '未安排',
    /* 整批排期读不到：第①条就是这一句，不许因为收进浮层就不说。 */
    readoutScheduleUnreadable: '这次没读到采集排期，所以间隔和下次都没有显示。',
    /* ② 压成数字式一行。 */
    presetIntervalsNote: '网页 30 分钟 / RSS 15 分钟 / 接口 10 分钟 / 状态页 2 分钟 / 宏观指标 6 小时；频繁约为均衡的 1/3，最快是状态页每分钟一次。',
    nextIsEstimateNote: '「下次」是推算的，会随任务队列前后浮动，不是承诺时刻；正在采集时不给倒计时。',
    readoutEdgesNote: '手动档只在点按钮或事件驱动时采，没有下次；排期读不到就写读不到，不写 0、也不写从未。'
  },
  credentials: {
    title: '访问凭证',
    credentialRef: '凭证引用',
    testCredentials: '保存并验证连接',
    saveApiKey: '保存 API Key',
    requestBudget: '请求额度：{maxRequests} 次 / {windowSeconds} 秒',
    placeholder: '输入 API Key'
  },
  beaUserIdGuide: {
    title: 'BEA UserID',
    action: '获取 UserID',
    modalTitle: '获取 BEA UserID',
    steps: {
      required: 'BEA UserID 免费，PCE 与 GDP 实际值采集需要该 UserID。',
      register: '点击下方按钮打开 BEA 官方注册页面。',
      keep: '完成注册后，请保留获发的 UserID。'
    },
    configureInMacroCalendar: '注册后，请在“设置 > 宏观日历”中配置 UserID。',
    openRegistration: '打开 BEA 注册页面'
  },
  sourceSpecific: {
    title: '来源专属选项',
    empty: '当前来源没有额外可见字段。'
  },
  /**
   * 设置页只放**短句**：这里不显示内容，套全句会变成「先显示上次同步的内容」而那儿什么都没显示。
   * 全句只用在会显示内容的地方（经济日历错误态、日报）。
   */
  unavailableShort: '官方源暂时不可用',
  unavailableCountOne: '含 {count} 个不可用的源',
  unavailableCountOther: '含 {count} 个不可用的源',
  unavailableReasonCode: '原因码：{code}',
  /** 只给 ⓘ 的可访问名用：它是名字，不是句子（句子那个带 `{code}`）。 */
  unavailableReasonCodeAria: '原因码',
  'health.runAction.infoAria': '立即运行的说明',
  /** 不可用源的策略组整组停用：**通用结构**，任何不可用源都同一句，不针对某个源。 */
  collectionPolicyStopped: '同步已停止；恢复后自动生效，恢复时间未知',
  /* C8：另一处保存了同一域，而本页有未保存的草稿。只提示，不覆盖。 */
  otherSideChanged: '另一处已修改了这里的设置，你正在填的内容没有动。',
  reloadOtherSide: '重新载入',
  keepEditing: '继续编辑',
  automaticSyncStopped: '自动同步已停止',
  lastSuccessfulSync: '上次成功同步：{date}',
  /* 「业务设置」左列那三项（用户 2026-11-10：切到业务设置后左列只有这三项）。 */
  /* 第四项（用户 2026-11-14 定，中间撤过一次又恢复）：它与「日历」「舆情」同级，但管的是**数据源**——
     这四项指标各自用哪些源、开不开。和卡片上那个「预期来源」齿轮是两件事，别混成一处。 */
  businessTabs: { dashboard: '看板', calendar: '日历', sentiment: '舆情', coreIndicators: '核心指标' },
  businessTabsAria: '业务设置',
  /* 左列三项的副标题：写**有用的事实**（模块数 / 源数），数字从数据层算。 */
  /* 量词是「项指标」：这一项数的是指标，不是来源（写成「N 个源」会让读者以为这里能接数据源）。 */
  businessSubtitle: { modules: '{count} 个模块', sources: '{count} 个源', indicators: '{count} 项指标', coreIndicators: '{groups} 类 · {indicators} 项指标' },
  /* 看板页签的分组名：能复用既有标题键的都用既有键（各模块在 dashboardSourceModules 里指过去），
     这里只放**没有现成标题键**的那几个。 */
  dashboardModuleTitles: {
    policyPath: '政策路径',
    marketState: '市场状态'
  },
  /* 采集与数据里「背后的源没开启」的项：整行可点，跳到那个源的配置页。 */
  openSourceConfig: '打开 {name} 的配置',
  /* 卡片行尾的格级开关：可访问名必须带格名，否则读屏只听到一个没有对象的「开关」。 */
  cellEnabled: { disable: '停用 {cell} 这一格', enable: '启用 {cell} 这一格' },
  /**
   * **标准表写库失败**（用户 2026-11-19）：与「没采到」是两件事，必须两句话。
   *
   * 采集成功、值也拿到了，只是没写进标准表——读者要做的事完全不同（不是去查网络和凭据）。
   * 键按 `firstErrorCode` 的闭集映射，不拼句子；界面上进状态与 ⓘ，**行上不加警告色**。
   */
  writeFailure: {
    'standard-write-failed': '采到了，但没写进标准表（写入失败）',
    'value-shape-rejected': '采到了，但值的形状被拒，没写进标准表',
  },
  writeFailureAria: '这一行的值是旧的：最近一次采集成功，但没写进标准表。原因：{reason}',
  /**
   * **采集有没有产出**（用户 2026-11-21）：这两句回答「这个源还在不在工作」，与上面的「采到了没写进
   * 标准表」是两件事。**两者不许合并成一句**——「没抓到」和「抓到了但处理不了」是两种病：
   * 前者要查源/网络，后者要查我们的解析；写成一句话，读者永远不知道该去查哪边。
   * 值来自采集侧闭集 `staleReason`；读不到状态时走既有的「状态暂时读不到」，没有第三句话。
   */
  staleReason: {
    'no-output': '这个源已经 {hours} 小时没有新内容了',
    'normalize-failing': '这个源连续 {count} 次解析失败，抓到了但没变成条目',
  },
  /**
   * 「核心指标」那组配置的文案（用户 2026-11-14）。
   *
   * 每格三样：**现状**（只读：期次 / 来源 / 值 / 成交量 / 观测时刻）+ 来源顺序 + 两个显示开关。
   * **四种空态必须各有一句**——尤其「本期已发布 · 盘口已下架」：那是正常态（盘按期结算下架），
   * 不单列读者会以为这个指标一直没盘。
   */
  coreIndicators: {
    title: '核心指标',
    metrics: { cpiYoy: 'CPI 年率', coreCpiYoy: '核心 CPI 年率', nonfarmPayrolls: '新增就业', corePceYoy: '核心 PCE 年率' },
    /* 三组 + 十二项：**组名与指标名都从 `macroIndicatorCardGroups` 的顺序来**。
       指标名不按「组名 + 行名」拼：拼出来是「CPI 核心年率」，而产品口径是「核心 CPI 年率」。 */
    groups: { cpi: 'CPI', payrolls: '新增就业', pce: 'PCE' },
    metricNames: {
      cpiYoy: 'CPI 年率', cpiMom: 'CPI 月率', coreCpiYoy: '核心 CPI 年率', coreCpiMom: '核心 CPI 月率',
      nonfarm: '非农', unemployment: '失业率', avgHourlyMom: '时薪月率', avgHourlyYoy: '时薪年率',
      pceYoy: 'PCE 年率', pceMom: 'PCE 月率', corePceYoy: '核心 PCE 年率', corePceMom: '核心 PCE 月率'
    },
    sourceOrder: {
      label: '来源顺序',
      /* 默认链**只有两档**：盘口 → 数据商预期。手填不在这条链里——它只能被显式选「只用手填」，
       否则一个手填值会静默顶掉将来才开的盘（2026-11-14 用户定）。 */
    options: { defaultChain: '盘口 → 数据商预期', marketOnly: '只用盘口', surveyOnly: '只用数据商预期', manualOnly: '只用手填' }
    },
    /* 「数据商预期」= 数据源自己在发布前汇总的分析师预期中值；**不是我们去发问卷**（用户 2026-11-14）。
       悬停里点明是哪家源给的，所以卡片上不必写「问卷」这种像我们动作的词。 */
    sources: { market: '盘口反推', provider: '数据商预期', manual: '手填' },
    /* 「核心指标」菜单里那一行源：类型标签 + 页脚两句。**只列取值源**——盘口是预期来源，
       归卡片齿轮，不进这里（否则读者会以为它能供数，关了却发现数还在）。 */
    valueSourceType: { official: '官方', provider: '数据商' },
    valueSourceFrequencyReadonly: '频率只读',
    /* 这里那颗开关**就是源自己的启停**（和「日历」页按源列的是同一个事实），不是这份菜单的私有配置——
       所以要把共用后果写在页脚，别让读者以为「只对这个指标关了」。 */
    valueSourceFootnote: '关闭某个源不会删除历史数据，只是不再采集；**同一个源在多个指标下共用这一颗开关**。',
    valueSourceShared: '共用同一颗源开关',
  /* 总闸关掉时那一行的小按钮：去哪里开这个源。 */
  valueSourceOpenSource: '去数据源开启',
    valueSourceEmpty: '这个指标还没有可用来源。',
    /* 腿全被读者关掉：这是他自己的选择，不是「暂无数据」——两种状态不许长成一句话。 */
    valueSourceAllClosed: '所有源已关闭（你可调整）',
    providerExpectationTitle: '由数据源（{provider}）在发布前汇总的分析师预期中值',
    showVolume: '显示成交量',
    showAsOf: '显示观测时刻',
    empty: {
      noMarket: '本期无盘 · 已退到商业源',
      marketSettled: '本期已发布 · 盘口已下架',
      incomplete: '必需项不全，不显示',
      unconfigured: '尚未选择来源'
    }
  },
  /* 需要 API Key 但还没配：开关不可用，旁边一颗 ⓘ 说这一句（正文不放整句）。 */
  credentialRequiredToEnable: '先配置 API Key',
  credentialRequiredToEnableAria: '为什么这个开关现在不能开',
  /* 待接入的源：整组启停不可操作，提示只说「还没接入」（短句，不是长说明）。 */
  providerPending: '这个源还没接入',
  /** 只验证密钥的源：开关对它没有作用。只说「这个源不采集」，不写「本版」这种进度。 */
  providerPendingAria: '为什么这个开关现在不能开',
  /* 页头那颗**整组**启停（该来源下全部能力）：可访问名带来源名，别只念「开关」。 */
  toggleProviderEnable: '启用 {name} 的全部能力',
  toggleProviderDisable: '停用 {name} 的全部能力',
  /** 源详情里那行：这个源被哪些模块用（0 个模块时整行不显示）。 */
  usedInModules: '用在哪些模块',
  /* 「日历」筛选下的两个组名：判据是 calendarFeedRegistry 的 owner，不是手抄表（用户 2026-11-10）。 */
  calendarGroups: {
    official: '官方源',
    aggregate: '聚合源'
  },
  /* 右详情那一个折叠块的头：健康四格 + 采集策略都住在它里面（用户 2026-11-10）。 */
  detailsBlockTitle: '健康与采集策略',
  health: {
    title: '来源健康',
    runtimeStatus: '运行状态',
    lastSuccessAt: '最近成功',
    lastFailureAt: '最近失败',
    consecutiveFailures: '连续失败',
    lastRunSummary: '最近运行摘要',
    empty: '暂无',
    /* B4 来源健康四格：今天有没有读数 / 上次成功 / 为什么没在采 / 能不能立刻采。 */
    todayReading: '今天的读数',
    todayReadingYes: '有 · {time}',
    todayReadingNo: '今天还没有',
    noSuccess: '没有成功记录',
    /* 「未知」要自解释：这一档既可能是日历类源没有逐次记录、也可能是这一屏读失败。
       原因进同一行标签旁的 ⓘ，值这里给能读懂的短词（不许只印两个字）。 */
    unknown: '状态暂时读不到',
    unknownReason: '这类来源只按提供方汇总运行，没有逐次记录',
    /* 这两句只进标签旁的 ⓘ：正文只留状态词（用户 2026-11-10）。 */
    unknownReasonAria: '未知原因的说明',
    automaticSyncStoppedAria: '自动同步已停止的说明',
    whyNotCollecting: '为什么没在采',
    runNowAnswer: '能不能立刻采',
    refreshStale: '刚跑完，读数还没刷新',
    reasons: {
      disabled: '未启用',
      'missing-credential': '缺凭据',
      unavailable: '平台取不到',
      'never-ran': '从没成功采过',
      'not-ready': '还没接入完成',
      manual: '手动模式，不会自动采集',
      'product-owned': '由产品自己的采集作业负责',
      collecting: '按计划采集中',
      unknown: '状态暂时读不到'
    },
    /* B5 立即运行：三态（可运行 / 正在运行 / 结果）。禁用时按钮文案就是原因，
       这一行再用 role=status 说一句「跑完会自动恢复」——禁用按钮不进 Tab、读屏也读不到。 */
    runAction: {
      run: '立即运行',
      running: '正在运行',
      runningInfo: '正在运行，跑完会自动恢复',
      runningInfoAria: '立即运行的说明',
      failedToStart: '没有发出请求，请重试。'
    },
    runNow: {
      yes: '可以',
      /* 正文只留状态词：为什么不能在这里运行进同一行标签旁的 ⓘ。 */
      unsupported: '不可运行',
      unsupportedReason: '平台没有为这个来源提供在这里运行的入口。',
      unsupportedReasonAria: '为什么不可运行',
      'not-ready': '还没接入完成',
      unavailable: '现在取不到数据，恢复后再试',
      'missing-credential': '先填好凭据',
      disabled: '先启用这个来源'
    },
    statuses: {
      healthy: '健康',
      'multiple-failures': '多次失败',
      'data-stale': '数据偏旧',
      failed: '失败',
      paused: '已关闭'
    }
  },
  /* 只给「本版只验证密钥」的源用的一行：四态常显，刷新后回到「已保存待验证」。 */
  credentialVerification: {
    savedUnverified: '已保存，还没验证过；点「测试连接」',
    failed: '连接失败：{reason}',
    // 一句就够：后面那半句是在讲我们做到哪一步，不进界面（用户 2026-11-13）。
    succeeded: '连接正常'
  },
  actions: {
    save: '保存'
  },
  translationPreferences: {
    title: '翻译偏好',
    loading: '正在读取翻译设置…',
    loadFailed: '翻译设置读取失败，请重试。',
    autoTranslateEnabled: '自动翻译',
    targetLocale: '目标语言',
    translationModel: '翻译模型',
    translateTitle: '翻译标题',
    translateSummary: '翻译摘要',
    translateEvidenceExcerpt: '翻译证据摘录',
    queueMissing: '翻译当前筛选结果',
    saving: '保存中…',
    saved: '已保存',
    saveFailed: '保存失败，请重试。',
    queueFailed: '翻译任务提交失败，请重试。',
    queueQueued: '翻译任务已提交。',
    followModelServiceDefault: '跟随模型服务默认',
    defaultModelNotConfigured: '未设置默认翻译模型',
    defaultModelUnavailable: '默认翻译模型当前不可用',
    moduleStatus: '翻译任务',
    pendingCount: '待处理',
    failedCount: '失败',
    translatedCount: '已翻译',
    lastJobAt: '最近任务',
    savedThisSession: '设置已保存',
    joiner: ' · ',
    labelSep: '：',
    parenOpen: '（',
    parenClose: '）',
    modelPathSep: ' / ',
    targetLocales: {
      'follow-app': '跟随应用语言',
      'zh-CN': '简体中文',
      'en-US': 'English'
    }
  }
},
  'en-US': {
  syncRun: {
    title: 'Run log',
    window: { '24h': 'Last 24 hours', '7d': 'Last 7 days', all: 'All (with daily totals)' },
    outcome: { any: 'Any outcome', succeeded: 'Succeeded', failed: 'Failed', running: 'Running' },
    columns: { time: 'Time', task: 'Task', source: 'Source', action: 'Action', outcome: 'Outcome', analysis: 'Analysis', duration: 'Duration', detail: 'Detail' },
    actions: { collect: 'Scheduled run', refresh: 'Manual run', analysis: 'Analysis', configure: 'Configuration', test: 'Connection test', import: 'File import', other: 'Other' },
    outcomes: { succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled', running: 'Running' },
    /** 任务成功 ≠ 分析成功：分析任务会以 completed 收尾，而分析本身可能被拒绝发布。 */
    analysis: {
      states: {
        succeeded: 'Published',
        failed: 'Not published',
        'invalid-output': 'Not published',
        cancelled: 'Cancelled',
        running: 'Running',
        queued: 'Queued',
        stale: 'Stale',
        superseded: 'Superseded'
      },
      notApplicable: '—',
      notApplicableHint: 'This task does not produce an analysis',
      unlinked: 'No link recorded',
      unlinkedHint: 'No analysis record is linked to this task run; the link write-back has not arrived yet',
      unavailable: 'Analysis result unavailable',
      unavailableHint: 'This run record carried no analysis result; if a retry still shows this, report it',
      reasonFallback: 'This analysis was not published',
      open: 'View this analysis',
      close: 'Hide this analysis',
      recordTitle: 'Analysis record',
      fields: { runId: 'Record', started: 'Started', completed: 'Ended', model: 'Model', reason: 'Reason', code: 'Error code', detailCode: 'Detail code' },
      notRecorded: 'Not recorded'
    },
    focus: {
      missing: 'That record was not found',
      missingHint: 'It may be older than the newest 500 runs this page can read (older runs are only kept as daily totals), or the link did not come from this machine.'
    },
    /** The reader sees the sentence; the code itself stays in the element's title. */
    failureCodes: {
      'analysis-timeout': 'Analysis timed out before the model answered',
      'analysis-invalid-job-payload': 'The analysis task payload was incomplete',
      'analysis-invalid-job-result': 'The analysis task returned an invalid result',
      'analysis-invalid-request': 'The analysis request was invalid',
      'analysis-already-available': 'A usable analysis already exists; this one was skipped',
      'analysis-not-eligible': 'This item does not qualify for analysis',
      'analysis-summary-not-found': 'The analysis summary is missing',
      'analysis-event-group-not-found': 'The event group is missing',
      'analysis-follow-up-unavailable': 'Follow-up analysis is unavailable',
      'daily-briefing-document-too-large': 'The briefing exceeded its length limit',
      'daily-briefing-model-half-bound': 'The briefing has no usable model',
      'platform-transport-unavailable': 'The platform network component is unavailable; check the proxy setting',
      'provider-disabled': 'This source is switched off',
      'parser-output-empty': 'Content arrived but the parser produced nothing',
      'credential-missing': 'No API key is configured yet',
      'credential-not-configured': 'No credential is configured yet',
      'credential-invalid': 'The source rejected the API key',
      'rate-limited': 'Rate limited by the source; it will retry',
      'request-timeout': 'The request timed out; it will retry',
      'transport-unavailable': 'The network is unreachable; check the proxy setting',
      'response-unavailable': 'The source returned nothing',
      'response-shape-invalid': 'The source answered in an unexpected shape',
      'plan-restricted': 'This endpoint is not available on the current plan',
      /* Exhausted quota is not a restricted plan: it is gone for this month. No recovery date is stated. */
      'credits-exhausted': "This month's API quota is used up",
      'invalid-json': 'The source returned content that is not valid JSON',
      cancelled: 'Cancelled',
      'handler-error': 'The task failed'
    },
    failureUnknown: 'The task failed; it will retry automatically',
    failureCodeHint: 'Error code: {code}',
    tasks: {
      'market-intelligence.collectSource': 'Source collection',
      'market-intelligence.refreshMacroCalendar': 'Official calendar refresh',
      'market-intelligence.refreshMacroCalendar.manual.macro-calendar-fed': 'Official calendar refresh (manual)',
      'market-intelligence.refreshMacroCalendar.manual.macro-calendar-bea': 'Official calendar refresh (manual)',
      'market-intelligence.refreshBeaOfficialReleases': 'BEA official releases',
      'market-intelligence.syncBlsScheduleAndValues': 'BLS schedule and values',
      'market-intelligence.refreshMarketCalendar.economic-data': 'Market calendar · economic data',
      'market-intelligence.refreshMarketCalendar.financial-events': 'Market calendar · financial events',
      'market-intelligence.refreshMarketCalendar.central-bank-activities': 'Market calendar · central bank activities',
      'market-intelligence.collect-macro-market': 'Macro market quotes',
      'market-intelligence.collect-cross-asset-index': 'Nasdaq index',
      'market-intelligence.collect-realmarketapi-dxy': 'Dollar index',
      'market-intelligence.collect-policy-path': 'Fed decision market',
      'market-intelligence.runMarketAnalysis': 'AI analysis',
      'market-intelligence.freezeMarketAnalysisSnapshot': 'Analysis snapshot',
      'market-intelligence.dailyBriefing': 'Daily briefing',
      'market-intelligence.translateItems': 'Translation task',
      'market-intelligence.scoreNewsSentiment': 'Sentiment scoring',
      'market-intelligence.enrichNewsDocuments': 'Article body fetch',
      'market-intelligence.normalizeRawRecords': 'Raw record normalization',
      'market-intelligence.assessChangedItems': 'Change assessment',
      'market-intelligence.groupMarketAnalysisChange': 'Change grouping',
      'market-intelligence.recoverMarketAnalysisRuns': 'Analysis recovery',
      'market-intelligence.analysisSessionSlots': 'Analysis sessions',
      'market-intelligence.verifyMarketAnalysisPredictions': 'Prediction check',
      'market-intelligence.refreshSentimentAggregates': 'Sentiment rollup',
      'market-intelligence.retain-market-history': 'History retention'
    },
    joiner: ' · ',
    loading: 'Reading…',
    exportCsv: 'Copy CSV',
    exported: 'Copied to the clipboard',
    exportFailed: 'Could not write to the clipboard',
    allTasks: 'All tasks',
    allSourcesNote: '—',
    noSourceHint: 'This task names no single source: it reads stored records or all sources at once',
    infoAria: 'About this run log',
    allSources: 'All sources',
    sourceFilterNone: 'No source',
    truncatedNotice: 'Loaded the latest {count} runs; this window holds more',
    exportTruncated: 'Exported the latest {count} runs; the rest of this window was not exported',
    showing: 'Showing {shown} of {total}',
    retention: 'Details are kept 30 days; older runs only survive as daily counts',
    page: 'Page {page} of {pages}', previous: 'Previous', next: 'Next',
    csvHeader: ['Time', 'Task', 'Source', 'Action', 'Outcome', 'Duration (ms)', 'Failure code', 'Correlation', 'Detail', 'Total', 'Succeeded', 'Failed', 'Skipped'],
    counts: '{succeeded} of {total} succeeded',
    countsFailed: '{failed} failed',
    countsReasons: '{failed} failed ({reasons})',
    countsSkipped: '{skipped} skipped',
    countsSeparator: ', ',
    oldRecordNote: 'Older record — no item count was stored',
    resultReasons: {
      'model.timeout': 'This timed out before it finished',
      'model.rate-limited': 'The model service was rate-limiting, so this batch did not run',
      'model.not-configured': 'No usable model is configured — set one up in Settings.',
      'model.output-invalid': 'The model returned something that did not fit the expected format, so it was not used',
      'translation.undetermined': 'We could not tell why this time',
      'translation.auto-off': 'Automatic translation is off, so nothing was translated'
    },
    resultReasonTags: {
      'model.timeout': 'timeout',
      'model.rate-limited': 'rate limited',
      'model.not-configured': 'model not configured',
      'model.output-invalid': 'invalid output',
      'translation.undetermined': 'cause unknown',
      'translation.auto-off': 'auto-translation off'
    },
    resultReasonUnknown: 'We could not tell why this time',
    aggregates: {
      title: 'Daily totals',
      note: 'A daily total keeps one day of one task: how many times it ran and how many failed (UTC day boundaries). No reasons, no durations; at most the newest 60 day-and-task rows are shown.',
      columns: { day: 'Day (UTC)', task: 'Task', runs: 'Runs', failures: 'Failures' },
      empty: 'Nothing to show yet — detail is kept for 30 days, and only older dates fold into daily totals.',
      unavailable: {
        'memory-store-has-no-aggregates': 'This machine does not save daily totals, so older days cannot be shown.',
        'aggregates-unavailable': 'The daily totals cannot be read right now; try again later.'
      }
    }
  },

  sourceCategories: { macro: 'Macro', crypto: 'Crypto market', aggregate: 'Aggregate data providers', system: 'System & status' },
  /** Source-list conditions (C5): the chip says "value · N left"; the clear button is one word. */
  /** 每个源一句人话（分组副标题与详情页标题下一行）。键形 settings.intelligenceSources.sourceSummary.<sourceId>。 */
  sourceSummary: {
    'macro-calendar-0xrouter-economic-data': 'Market-sourced economic release schedule; optional supplement, collected only after you enable it',
    'macro-calendar-0xrouter-financial-events': 'Market-sourced financial event schedule; optional supplement, collected only after you enable it',
    'macro-calendar-0xrouter-central-bank-activities': 'Market-sourced central-bank activity schedule; optional supplement, collected only after you enable it',
    '0xrouter-aggregate-provider': 'Shared credential for the three market calendars',
    'alternative-fear-greed': 'The current Fear & Greed reading',
    'macro-calendar-narwhal-economic-data': 'Economic release schedule and market expectations',
    'macro-calendar-narwhal-financial-events': 'When financial events happen',
    'macro-calendar-narwhal-central-bank-activities': 'Central bank meetings and public events',
    'macro-calendar-narwhal-holidays': 'Exchange closures, early closes and late opens',
    'bea-economic-series': 'BEA figures for GDP and PCE',
    'binance-announcements': 'Binance announcements: listings, delistings and rule changes',
    'binance-api-updates': 'Maintenance only; nothing here is shown to readers yet',
    'binance-square-news': 'Binance Square news feed (Binance News): crypto and macro briefs; readers see its items in the Sentiment section',
    'binance-futures-positioning': 'Perpetual open interest and the funding rate',
    '0xrouter-futures-long-short-ratio': 'Binance-only long/short ratio, three series (top positions, top accounts, all accounts), last 7 days',
    'binance-futures-long-short-ratio': 'Binance direct long/short ratio, three series (top positions, top accounts, all accounts), last 7 days; free and outside the 0xRouter quota',
    '0xrouter-futures-liquidation-map': 'Estimated liquidation clusters by price level, last 7 days; a model estimate, not exchange liquidation data',
    '0xrouter-futures-liquidation-flow': 'Long/short liquidation notional by hour, latest liquidation orders (up to 100) and max pain; Binance only, sourced from 0xRouter',
    '0xrouter-futures-positioning-flows': 'Net position, CVD, aggressive buy/sell notional and cross-venue funding spread; single venue, aggregates are not trusted',
    '0xrouter-hyperliquid-whales': 'On-chain whale positions, Hyperliquid only; entry price, leverage, direction and size',
    'binance-spot-market': 'BTC and ETH spot quotes with turnover',
    'bls-economic-series': 'US BLS economic indicator values',
    'cftc-rss': 'CFTC press releases: enforcement, rules and staff advisories; readers see its items in the Sentiment section',
    'coinbase-status': 'Maintenance only; nothing here is shown to readers yet',
    'cointelegraph-rss': 'Crypto headlines and summaries from Cointelegraph',
    'theblock-rss': 'Crypto headlines and summaries from The Block',
    'thedefiant-rss': 'Crypto headlines and summaries from The Defiant',
    'cryptobriefing-rss': 'Crypto headlines and summaries from Crypto Briefing',
    'panews-rss': 'Chinese crypto headlines and summaries from PANews',
    'decrypt-rss': 'Crypto headlines and summaries from Decrypt',
    'coindesk-rss': 'Crypto headlines and summaries from CoinDesk',
    'coingecko-market': 'Total crypto market cap, turnover and BTC share',
    'coinmarketcal': 'Crypto event entries, by coin and date',
    'cryptoetf-etf-flows': 'Daily net flows into BTC and ETH spot ETFs',
    'cryptopanic': 'Aggregated crypto headlines, grouped by coin',
    'defillama-stablecoins': 'Total stablecoin supply and its recent change',
    'defillama-tvl': 'Total value locked per chain and its recent change',
    'deribit-options': 'Implied-volatility skew from Deribit options; collected hourly, needs a proxy',
    'ethereum-foundation-blog': 'Maintenance only; nothing here is shown to readers yet',
    'federal-reserve-rss': 'Fed statements and the chair’s speeches, official text; readers see its items in the Sentiment section',
    'fred': 'Legacy indicator feed, replaced by rates and liquidity',
    'fred-rates-liquidity': 'US Treasury yields and inflation expectations, daily close',
    'github-releases': 'Maintenance only; nothing here is shown to readers yet',
    'kraken-status': 'Maintenance only; nothing here is shown to readers yet',
    'kraken-system-status': 'Maintenance only; nothing here is shown to readers yet',
    'macro-calendar-bea': 'BEA official release schedule',
    'macro-calendar-bls': 'BLS official release schedule',
    'macro-calendar-coinmarketcal': 'Crypto events and token event dates',
    'macro-calendar-fed': 'The official schedule of Fed meetings and speeches',
    'okx-api-announcements': 'OKX API changes: outages, fields and rate limits',
    'okx-latest-announcements': 'OKX latest announcements: listings, delistings and rule changes',
    'policy-path-market': 'Implied odds for the next rate decision, hike versus cut',
    'realmarketapi-market': 'The dollar index, current level and short-term change',
    'sec-rss': 'US SEC press releases: enforcement and rule proposals',
    'solana-status': 'Maintenance only; nothing here is shown to readers yet',
    'treasury-fiscal-data': 'Daily balances in the US Treasury account',
    'twelve-data-market': 'Dollar, gold and offshore yuan quotes',
  },
  sourceNames: {
    'macro-calendar-0xrouter-economic-data': 'Market calendar · economic data',
    'macro-calendar-0xrouter-financial-events': 'Market calendar · financial events',
    'macro-calendar-0xrouter-central-bank-activities': 'Market calendar · central bank activities',
    'macro-calendar-fed': 'Federal Reserve official schedule', 'federal-reserve-rss': 'Federal Reserve press releases',
    'macro-calendar-bea': 'BEA official releases', 'bea-economic-series': 'BEA economic data',
    'macro-calendar-bls': 'BLS official schedule', 'bls-economic-series': 'BLS economic data',
    'macro-calendar-narwhal-economic-data': 'Narwhal economic data',
    'macro-calendar-narwhal-financial-events': 'Narwhal financial events',
    'macro-calendar-narwhal-central-bank-activities': 'Narwhal central bank activities',
    'macro-calendar-narwhal-holidays': 'Narwhal market holidays',
    'fred-rates-liquidity': 'Treasury rates and liquidity', fred: 'FRED (deprecated)',
    'treasury-fiscal-data': 'Treasury fiscal data', 'sec-rss': 'SEC regulatory notices', 'cftc-rss': 'CFTC regulatory notices',
    'binance-announcements': 'Binance announcements', 'binance-api-updates': 'Binance API updates',
    'binance-spot-market': 'Binance spot market', 'binance-futures-positioning': 'Binance futures positioning',
    '0xrouter-futures-long-short-ratio': 'Futures long/short ratio (0xRouter, fallback)',
    'binance-futures-long-short-ratio': 'Futures long/short ratio (Binance)',
    '0xrouter-futures-liquidation-map': 'Futures liquidation map (0xRouter, estimated)',
    '0xrouter-futures-liquidation-flow': 'Futures liquidation flow (0xRouter)',
    '0xrouter-futures-positioning-flows': 'Futures positioning and volume flows (0xRouter)',
    '0xrouter-hyperliquid-whales': 'On-chain whale positions (Hyperliquid)',
    'okx-latest-announcements': 'OKX latest announcements',
    'okx-api-announcements': 'OKX API announcements', 'coingecko-market': 'CoinGecko market data',
    'defillama-stablecoins': 'DeFiLlama stablecoins', 'defillama-tvl': 'DeFiLlama TVL', 'deribit-options': 'Deribit options',
    'alternative-fear-greed': 'Fear and greed index', 'coindesk-rss': 'CoinDesk news',
    'ethereum-foundation-blog': 'Ethereum Foundation blog', cryptopanic: 'CryptoPanic news',
    coinmarketcal: 'CoinMarketCal news (legacy)', 'macro-calendar-coinmarketcal': 'CoinMarketCal event calendar',
    'cryptoetf-etf-flows': 'CryptoETF ETF flows',
    '0xrouter-aggregate-provider': '0xRouter credential anchor',
    'realmarketapi-market': 'RealMarketAPI dollar index', 'twelve-data-market': 'Twelve Data macro market data',
    'policy-path-market': 'FOMC decision market',
    'coinbase-status': 'Coinbase status', 'kraken-status': 'Kraken status',
    'kraken-system-status': 'Kraken system status', 'solana-status': 'Solana status',
    'github-releases': 'GitHub releases'
  },
  providerNames: {
    fed: 'Federal Reserve', bea: 'Bureau of Economic Analysis', bls: 'Bureau of Labor Statistics', fred: 'FRED', 'policy-path': 'Polymarket',
    treasury: 'US Treasury', sec: 'US SEC', cftc: 'US CFTC',
    binance: 'Binance', okx: 'OKX', coingecko: 'CoinGecko', defillama: 'DeFiLlama',
    'alternative-me': 'Alternative.me', coindesk: 'CoinDesk', 'ethereum-foundation': 'Ethereum Foundation', deribit: 'Deribit',
    cryptopanic: 'CryptoPanic', coinmarketcal: 'CoinMarketCal', '0xrouter': '0xRouter', narwhal: 'Narwhal', cryptoetf: 'CryptoETF',
    realmarketapi: 'RealMarketAPI', 'twelve-data': 'Twelve Data', coinbase: 'Coinbase',
    kraken: 'Kraken', solana: 'Solana', github: 'GitHub'
  },
  readinessLabels: { live: 'Available', 'fixture-ready': 'Fixture data', planned: 'Not connected' },

  sourceFilters: { all: 'Intelligence sources', calendar: 'Calendar', dashboard: 'Business settings', sentiment: 'Sentiment', pending: 'Pending', advanced: 'Advanced', other: 'Other' },
  sourceFilterLabel: 'Filter sources',
  sourceListModes: { grouped: 'Grouped', tiles: 'Tiles' },
  sourceBadges: { pending: 'Pending', advanced: 'Advanced', agent: 'Analyst', panel: 'Panel', calendar: 'Calendar', proxy: 'Proxy required' },
  proxyTag: 'VPN',
  proxyNotice: {
    title: 'This source needs a local proxy to connect',
    failedTitle: 'Connection failed: turn on your local proxy, then try again.',
    configuredFailedTitle: 'The proxy is not reachable: this attempt did not connect',
    configuredFailedBody: 'Check the proxy address and port, and that the proxy program is running, then try again.',
    body: 'Set “Proxy mode” to “Custom proxy” under Settings → Basic settings and enter your local address (for example http://127.0.0.1:7888), then try again.',
    action: 'Open proxy settings',
    configuredFailedAction: 'Check the proxy address'
  },
  agentNames: { crypto: 'Crypto', stocks: 'Stocks', futures: 'Futures' },
  panelNames: { dashboard: 'Dashboard', 'economic-calendar': 'Calendar' },
  toggleSource: { enable: 'Enable {name}', disable: 'Disable {name}' },
  advancedToggle: 'Advanced',
  credentialsRequired: 'API key required',
  providerNotices: {
    privateDataSource: 'Private data source: after registering an account, request an API Key from the developer.',
  },
  website: 'Website',
  signup: 'Sign up / Get key',
  testConnection: 'Test connection',
  rowTest: 'Test',
  rowTesting: 'Testing…',
  rowTestOk: 'Reachable',
  rowTestFailed: 'Unreachable',
  rowTestUnsupported: 'Not testable',
  jobRegistered: 'Auto job registered',
  jobNotRegistered: 'No auto job',
  coveredBySameCollection: 'Covered by the same collection run',
  connectionSucceeded: 'Connection verified.',
  connectionFailed: 'Connection could not be verified.',
  connectionUnsupported: 'This source is collected by a local sync job and has no connection test.',
  apiKey: { label: 'API Key', reveal: 'Show API key', hide: 'Hide API key', save: 'Save and verify', emptyHint: 'Enter an API key and save it.', savedHint: 'Saved; enter a new key to replace it.', revealFailed: 'Could not read the full key. Restart the app and try again.' },
  calendarSources: {
    title: 'Macro calendar', official: 'Official collection', market: 'Market calendar', pending: 'Pending connection', hint: 'Manage in the macro calendar',
    feeds: {
      'macro-calendar-fed': 'Federal Reserve Board (Fed)',
      'macro-calendar-bea': 'Bureau of Economic Analysis (BEA)',
      'macro-calendar-bls': 'Bureau of Labor Statistics (BLS)',
      'macro-calendar-narwhal-economic-data': 'Narwhal economic data',
      'macro-calendar-narwhal-financial-events': 'Narwhal financial events',
      'macro-calendar-narwhal-central-bank-activities': 'Narwhal central bank activities',
      'macro-calendar-narwhal-holidays': 'Narwhal market holidays',
      'macro-calendar-coinmarketcal': 'CoinMarketCal'
    }
  },
  title: 'Intelligence Sources',
  loading: 'Loading…',
  saving: 'Saving…',
  saved: 'Saved',
  disabledSaved: 'Disabled',
  enabledManualHint: 'Enabled. Manual mode does not collect automatically. Click Run Now.',
  enabledAutoCollectQueued: 'Enabled. The first collection run was queued automatically.',
  loadFailed: 'Load failed. Try again.',
  saveFailed: 'Save failed. Try again.',
  /** Action on the save-failure notice: re-runs that one write, not a whole reload. */
  saveFailureRetry: 'Retry',
  runFailed: 'Run now failed. Try again.',
  runQueued: 'Collection queued. Waiting for result…',
  runSucceeded: 'Collection succeeded.',
  testFailed: 'Credential test failed. Try again.',
  replayFailed: 'Replay request failed. Try again.',
  focusGroups: {
    globalMacro: 'Macro & regulation',
    digitalAssets: 'Crypto market',
    aggregateProviders: 'Aggregate data providers',
    multiMarketDynamic: 'Multi-Market / Dynamic',
    plannedMarkets: 'Planned Markets',
    pending: 'Pending connection',
    macroCalendar: 'Macro calendar'
  },
  groups: {
    'exchange-announcement': 'Exchange Announcements',
    'exchange-status': 'Exchange And Infra Status',
    'official-source': 'Official Sources',
    'mainstream-news': 'Mainstream News',
    'macro-regulation': 'Macro And Regulation'
  },
  layers: {
    macro: 'Macro Intelligence',
    industry: 'Industry Intelligence',
    asset: 'Asset Micro',
    exchange: 'Exchange',
    project: 'Project',
    infrastructure: 'Infrastructure'
  },
  readiness: {
    title: 'Implementation Status',
    layer: 'Intelligence layer',
    status: 'Collection status',
    plannedHint: 'This source has no collection adapter yet. Enabling it will not run until the items below are implemented.',
    fixtureReadyHint: 'This source is fixture-ready only. Use replay to validate; production enable, schedule, and run-now are disabled.',
    statuses: {
      live: 'Collectable',
      'fixture-ready': 'Fixture verified',
      planned: 'Planned'
    }
  },
  sources: {
    'binance-announcements': 'Binance Announcements',
    'binance-api-updates': 'Binance API Updates',
    'binance-spot-market': 'Binance Spot Market',
    'binance-futures-positioning': 'Binance Futures Positioning',
    'okx-latest-announcements': 'OKX Latest Announcements',
    'okx-api-announcements': 'OKX API Announcements',
    'coindesk-rss': 'CoinDesk RSS',
    cryptopanic: 'CryptoPanic',
    coinmarketcal: 'CoinMarketCal',
    'coingecko-market': 'CoinGecko Market',
    'ethereum-foundation-blog': 'Ethereum Foundation Blog',
    'github-releases': 'GitHub Releases',
    'sec-rss': 'SEC RSS',
    'cftc-rss': 'CFTC RSS',
    'federal-reserve-rss': 'Federal Reserve RSS',
    'bls-economic-series': 'BLS Macro Series',
    'bea-economic-series': 'BEA Macro Series',
    'fred-rates-liquidity': 'FRED Rates And Liquidity',
    'realmarketapi-market': 'RealMarketAPI Real DXY',
    'treasury-fiscal-data': 'Treasury Fiscal Data',
    fred: 'FRED',
    'alternative-fear-greed': 'Fear And Greed Index',
    'defillama-stablecoins': 'DeFiLlama Stablecoins',
    'defillama-tvl': 'DeFiLlama TVL',
    'kraken-system-status': 'Kraken SystemStatus',
    'coinbase-status': 'Coinbase Status',
    'kraken-status': 'Kraken Status',
    'solana-status': 'Solana Status'
  },
  adapters: {
    'html-page-poller': 'HTML Page Poller',
    'rss-poller': 'RSS Poller',
    'rest-api-poller': 'REST API Poller',
    'statuspage-poller': 'Statuspage Poller',
    'websocket-stream-consumer': 'WebSocket Stream Consumer'
  },
  status: {
    applied: 'Applied',
    notApplied: 'Not applied'
  },
  executionModes: {
    polling: 'Polling',
    websocket: 'WebSocket'
  },
  header: {
    runNow: 'Run Now',
    refreshHealth: 'Refresh Health',
    replay: 'Replay Window',
    adapter: 'Adapter',
    executionMode: 'Execution Mode'
  },
  collectionPolicy: {
    title: 'Collection Policy',
    collectionPreset: 'Collection Preset',
    frequency: 'Frequency',
    builtinCadence: 'Built-in cadence',
    builtinCadenceNote: 'This source is collected on a cadence built into the product; it cannot be changed here.',
    builtinCadenceNoteAria: 'About the built-in cadence',
    manualPresetNote: 'Manual mode does not collect automatically after enable. Use Run Now.',
    manualPresetNoteAria: 'About the collection preset',
    plannedNotConfigurable: 'This source is not implemented yet and cannot be enabled or configured.',
    notConfigurableAria: 'About why this row cannot be changed',
    productOwnedNote: 'A product-owned job collects this source; the switch at the end of its row controls it, while the collection preset does not apply.',
    onDemandNote: 'Read only when the chart draws; there is no collection cadence to set.',
    productOwnedNoteAria: 'About this source’s collection policy',
    stoppedBadge: 'Read-only for now',
    presets: {
      manual: 'Manual',
      balanced: 'Balanced',
      frequent: 'Frequent'
    },
    /**
     * The frequency row has one ⓘ with a **fixed four-line** popover (design 2026-11-13 v4):
     * (1) the current value — the only line that changes, one key per state, never assembled;
     * (2) the real interval of each preset, pressed into one numeric line;
     * (3) “next” is derived, not promised; (4) two edges: manual has no next run, and an
     * unreadable schedule says so instead of showing 0 or “never”.
     */
    durationMinutes: '{count} minutes',
    durationHours: '{count} hours',
    readoutNextAt: 'Every {interval} · about {time}',
    readoutRunning: 'Every {interval} · collecting now',
    readoutNotStarted: 'Every {interval} · not started yet',
    readoutNextUnreadable: 'Every {interval} · next run unreadable',
    readoutManual: 'Manual: no automatic collection',
    readoutDisabled: 'Disabled, not collected',
    readoutUnscheduled: 'Not scheduled',
    readoutScheduleUnreadable: 'The collection schedule could not be read this time, so neither the interval nor the next run is shown.',
    presetIntervalsNote: 'Web pages 30 minutes / RSS 15 minutes / APIs 10 minutes / status pages 2 minutes / macro metrics 6 hours; Frequent is about 1/3 of Balanced, and the fastest is once a minute on status pages.',
    nextIsEstimateNote: '“Next” is derived from the interval and drifts with the job queue; it is not a promised time, and no countdown is shown while a run is in progress.',
    readoutEdgesNote: 'Manual only collects on demand or on an event, so it has no next run; when the schedule cannot be read it says so instead of showing 0 or “never”.'
  },
  credentials: {
    title: 'Credentials',
    credentialRef: 'Credential Reference',
    testCredentials: 'Save And Verify Connection',
    saveApiKey: 'Save API Key',
    requestBudget: 'Request budget: {maxRequests} requests / {windowSeconds} seconds',
    placeholder: 'Enter API key'
  },
  beaUserIdGuide: {
    title: 'BEA UserID',
    action: 'Get UserID',
    modalTitle: 'Get a BEA UserID',
    steps: {
      required: 'A BEA UserID is free and required for PCE and GDP actual-value collection.',
      register: 'Click below to open the official BEA registration page.',
      keep: 'Complete registration and keep the issued UserID.'
    },
    configureInMacroCalendar: 'After registration, configure the UserID in Settings > Macro Calendar.',
    openRegistration: 'Open BEA registration'
  },
  sourceSpecific: {
    title: 'Source-Specific Options',
    empty: 'No extra visible fields for this source.'
  },
  unavailableShort: 'The official source is temporarily unavailable',
  unavailableCountOne: '{count} unavailable source',
  unavailableCountOther: '{count} unavailable sources',
  unavailableReasonCode: 'Reason code: {code}',
  unavailableReasonCodeAria: 'Reason code',
  'health.runAction.infoAria': 'About Run now',
  collectionPolicyStopped: 'Sync has stopped; it applies again automatically once it resumes — when that happens is unknown',
  otherSideChanged: 'Something changed here in another place. What you are typing was left alone.',
  reloadOtherSide: 'Reload',
  keepEditing: 'Keep editing',
  automaticSyncStopped: 'Automatic sync stopped',
  lastSuccessfulSync: 'Last successful sync: {date}',
  calendarGroups: {
    official: 'Official sources',
    aggregate: 'Aggregators'
  },
  businessTabs: { dashboard: 'Dashboard', calendar: 'Calendar', sentiment: 'Sentiment', coreIndicators: 'Core indicators' },
  businessTabsAria: 'Business settings',
  businessSubtitle: { modules: '{count} modules', sources: '{count} sources', indicators: '{count} indicators', coreIndicators: '{groups} groups · {indicators} indicators' },
  dashboardModuleTitles: {
    policyPath: 'Policy path',
    marketState: 'Market state'
  },
  openSourceConfig: 'Open the settings for {name}',
  cellEnabled: { disable: 'Stop reading the {cell} cell', enable: 'Read the {cell} cell again' },
  /**
   * A standard-table write failure is **not** a collection failure: the source answered, the value
   * arrived, it just never reached the standard table. Two different sentences, two different actions.
   */
  writeFailure: {
    'standard-write-failed': 'Collected, but writing to the standard table failed',
    'value-shape-rejected': 'Collected, but the value shape was rejected before writing',
  },
  writeFailureAria: 'This row is showing an older value: the last collection succeeded but was never written to the standard table. Reason: {reason}',
  /** Collection **output**, not collection success: "nothing fetched" and "fetched but unprocessable" are two
   * different illnesses and must stay two sentences — the reader's next step differs (source/network vs parser). */
  staleReason: {
    'no-output': 'This source has produced nothing new for {hours} hours',
    'normalize-failing': 'This source failed to parse {count} times in a row: items were fetched but never became entries',
  },
  coreIndicators: {
    title: 'Core indicators',
    metrics: { cpiYoy: 'CPI (YoY)', coreCpiYoy: 'Core CPI (YoY)', nonfarmPayrolls: 'Nonfarm payrolls', corePceYoy: 'Core PCE (YoY)' },
    groups: { cpi: 'CPI', payrolls: 'Payrolls', pce: 'PCE' },
    metricNames: {
      cpiYoy: 'CPI YoY', cpiMom: 'CPI MoM', coreCpiYoy: 'Core CPI YoY', coreCpiMom: 'Core CPI MoM',
      nonfarm: 'Nonfarm', unemployment: 'Unemployment', avgHourlyMom: 'Avg hourly MoM', avgHourlyYoy: 'Avg hourly YoY',
      pceYoy: 'PCE YoY', pceMom: 'PCE MoM', corePceYoy: 'Core PCE YoY', corePceMom: 'Core PCE MoM'
    },
    sourceOrder: {
      label: 'Source order',
      options: { defaultChain: 'Market → data provider', marketOnly: 'Market only', surveyOnly: 'Data provider only', manualOnly: 'Manual only' }
    },
    sources: { market: 'Market-implied', provider: 'Data provider expectation', manual: 'Manual' },
    valueSourceType: { official: 'Official', provider: 'Data provider' },
    valueSourceFrequencyReadonly: 'Frequency is read-only',
    valueSourceFootnote: 'Turning a source off keeps its history; it only stops collecting; **one source shares this switch across indicators**.',
    valueSourceShared: 'Same switch as the source itself',
  valueSourceOpenSource: 'Turn it on in data sources',
    valueSourceEmpty: 'No value source is available for this indicator yet.',
    valueSourceAllClosed: 'All sources are off (you can change this)',
    providerExpectationTitle: 'The analyst consensus the data source ({provider}) summarises before release',
    showVolume: 'Show volume',
    showAsOf: 'Show observation time',
    empty: {
      noMarket: 'No market this period · fell back to the survey',
      marketSettled: 'Published · the market is settled and gone',
      incomplete: 'Required fields missing; not shown',
      unconfigured: 'No source chosen yet'
    }
  },
  credentialRequiredToEnable: 'Set the API key first',
  credentialRequiredToEnableAria: 'About why this switch cannot be turned on yet',
  providerPending: 'This source is not wired up yet',
  providerPendingAria: 'About why this switch cannot be turned on yet',
  toggleProviderEnable: 'Turn on every capability of {name}',
  toggleProviderDisable: 'Turn off every capability of {name}',
  usedInModules: 'Used in modules',
  detailsBlockTitle: 'Health and collection policy',
  health: {
    title: 'Source Health',
    runtimeStatus: 'Runtime Status',
    lastSuccessAt: 'Last Success',
    lastFailureAt: 'Last Failure',
    consecutiveFailures: 'Consecutive Failures',
    lastRunSummary: 'Last Run Summary',
    empty: 'None',
    todayReading: "Today's reading",
    todayReadingYes: 'Yes · {time}',
    todayReadingNo: 'Nothing yet today',
    noSuccess: 'No successful run yet',
    unknown: 'Status unreadable for now',
    unknownReason: 'This kind of source is summarised per provider; there is no run-by-run record',
    unknownReasonAria: 'About unknown readings',
    automaticSyncStoppedAria: 'About automatic sync stopping',
    whyNotCollecting: 'Why it is not collecting',
    runNowAnswer: 'Can it run now',
    refreshStale: 'Just ran; the readings have not refreshed yet',
    reasons: {
      disabled: 'Not enabled',
      'missing-credential': 'Missing credential',
      unavailable: 'The platform cannot reach it',
      'never-ran': 'No successful run yet',
      'not-ready': 'Not wired up yet',
      manual: 'Manual mode: it does not collect on its own',
      'product-owned': "Collected by the product's own job",
      collecting: 'Collecting on schedule',
      unknown: 'Status unreadable for now'
    },
    runAction: {
      run: 'Run now',
      running: 'Running',
      runningInfo: 'Running; the button comes back when it finishes',
      runningInfoAria: 'About Run now',
      failedToStart: 'The request was not sent. Try again.'
    },
    runNow: {
      yes: 'Yes',
      unsupported: 'Cannot run',
      unsupportedReason: 'The platform does not offer a way to run this source from here.',
      unsupportedReasonAria: 'About why it cannot run',
      'not-ready': 'Not wired up yet',
      unavailable: 'It cannot be reached right now; try again after it recovers',
      'missing-credential': 'Set the credential first',
      disabled: 'Turn the source on first'
    },
    statuses: {
      healthy: 'Healthy',
      'multiple-failures': 'Repeated failures',
      'data-stale': 'Data is stale',
      failed: 'Failed',
      paused: 'Off'
    }
  },
  credentialVerification: {
    savedUnverified: 'Saved, not verified yet; use Test connection',
    failed: 'Connection failed: {reason}',
    succeeded: 'Connection works'
  },
  actions: {
    save: 'Save'
  },
  translationPreferences: {
    title: 'Translation Preferences',
    loading: 'Loading translation settings…',
    loadFailed: 'Translation settings could not be read. Try again.',
    autoTranslateEnabled: 'Auto translate',
    targetLocale: 'Target locale',
    translationModel: 'Translation model',
    translateTitle: 'Translate titles',
    translateSummary: 'Translate summaries',
    translateEvidenceExcerpt: 'Translate evidence excerpts',
    queueMissing: 'Translate current filter results',
    saving: 'Saving…',
    saved: 'Saved',
    saveFailed: 'Save failed. Try again.',
    queueFailed: 'Failed to queue translation job.',
    queueQueued: 'Translation job queued.',
    followModelServiceDefault: 'Follow model-service default',
    defaultModelNotConfigured: 'No default translation model configured',
    defaultModelUnavailable: 'Default translation model is unavailable',
    moduleStatus: 'Translation jobs',
    pendingCount: 'Pending',
    failedCount: 'Failed',
    translatedCount: 'Translated',
    lastJobAt: 'Last job',
    savedThisSession: 'Settings saved',
    joiner: ' · ',
    labelSep: ': ',
    parenOpen: ' (',
    parenClose: ')',
    modelPathSep: ' / ',
    targetLocales: {
      'follow-app': 'Follow app language',
      'zh-CN': 'Chinese (Simplified)',
      'en-US': 'English'
    }
  }
}
} as const
