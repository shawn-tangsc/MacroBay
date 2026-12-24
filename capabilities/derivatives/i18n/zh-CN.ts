/**
 * derivatives 能力包文案（zh-CN）——2026-12-19 自产品 `productText` 原样搬入，一字未改。
 *
 * 中文码表。
 *
 * 结构：`cockpit` / `cockpitDrawer` / `positioning` / `signalAnalysis` 四个界面域，
 * 以及 `triggerStatus.reasons` 与 `failureReasons` 两张原因码表（按码查，不压成固定句）。
 */
export const derivativesTextZh = {
  cockpit: {
    title: '戌狗 · 合约驾驶舱',
    cardName: '合约驾驶舱',
    cardInfoAria: '这张卡怎么看',
    assetGroup: '驾驶舱看哪个资产',
    assetBtc: 'BTC',
    assetEth: 'ETH',
    obsPrefix: 'OBS',
    notConnected: '未接',
    cellMissing: '没配置',
    cellDisabled: '未启用',
    sourceDisabled: '{source} 没启用',
    fundingSourceName: '币安永续',
    /** 清算在回落现取（库空）时中表那格的那一句：与「未接」分开。 */
    liquidationLoading: '正在取清算',
    dialFlow: '钱在怎么动',
    flowSubNotConnected: '流入',
    flowIn: '流入',
    flowOut: '流出',
    flowFlat: '走平',
    dialRisk: '哪里会炸',
    dialRemaining: '钱还剩多少',
    /* 现价取自库里快照时的时刻前缀（2026-12-14 三级回退）。 */
    snapshotAsOf: '数据 {time}',
    /* 卡面兜底（没拿到任何宿主数据）时的显式标记（2026-12-14）。 */
    sampleValuesNote: '样例值',
    range7d: '近 7 日 {range}',
    deltaWindow: '24h',
    funding: '资金费率',
    ratios: '多空比',
    ratioTopAccounts: '大户账户',
    ratioAllAccounts: '全账户',
    ratioTopPositions: '大户持仓',
    railNotConnected: '清算价位 未接',
    openAria: '打开合约驾驶舱详情'
  },
  cockpitDrawer: {
    title: '戌狗 · 合约驾驶舱',
    headerMeta: '读数 {time} · {count} 段',
    headerMetaNoTime: '{count} 段',
    sectionInfoAria: '这一段怎么看',
    assetBtc: 'BTC',
    assetEth: 'ETH',
    assetLabel: '标的 {asset}',
    asOfLabel: '读数 {time}',
    entry: '打开合约驾驶舱详情',
    navLabel: '抽屉内跳转',
    nav: {
      dials: '三只表', map: '清算地图', heatmap: '热力图', liquidation: '强平',
      liquidations: '爆仓柱', orders: '实时爆仓', series: '持仓与费率',
      ratios: '多空比', footprint: '密集带', whales: '巨鲸'
    },
    anchorDials: '三只表',
    /* 三只表放大后每只表自己的名字：与卡面同一句话（`cockpit.dialFlow` 等），不另起措辞。 */
    dialFlow: '钱在怎么动',
    dialRisk: '哪里会炸',
    dialRemaining: '钱还剩多少',
    /* 中表量程（2026-12-10）：按当天两侧距离自适应，写在表下。 */
    dialRange: '量程 ±{value}%',
    snapshotAsOf: '数据 {time}',
    /* 段级/抽屉级状态灯的句子（用户 2026-12-10）：一段一条、按原因分，不许再说「这张卡」。 */
    sectionLightOk: '这一段的数据已连通',
    sectionLightWarn: '这一段有一部分数据没到',
    sectionLightBad: '这一段的数据没读到（{code}）',
    sectionLightDisabled: '这一段的数据源没启用',
    sectionLightEmpty: '这一段时间窗里没有数据',
    sectionLightAbsent: '这一段的数据都未接',
    sectionLightLoading: '这一段正在读',
    drawerLightOk: '九段数据都连通',
    drawerLightBad: '关键数据没读到',
    drawerLightGaps: '{count} 段有缺口：{names}',
    drawerLightAllMuted: '九段数据都未接',
    sectionNameSeparator: '、',
    anchorSeries: '持仓与费率',
    anchorFunding: '资金费率',
    notConnected: '未接',
    anchorRatios: '多空比',
    anchorFootprint: '成交密集带',
    anchorLiquidation: '强平判定',
    sectionDials: '钱在怎么动 · 哪里会炸 · 钱还剩多少',
    sectionSeries: '持仓名义额与资金费率',
    sectionSeriesHow: '橙线是持仓名义额、紫线是费率：两条一起走说明加仓在花钱，一条走价格却不跟就是拥挤',
    sectionRatiosHow: '三条线一起看：都在 1 之上是多头占优，分岔说明大户和全市场看法不一样',
    sectionFootprintHow: '看最粗那一条落在哪个价位：那是这七天成交堆得最多的地方',
    sectionLiquidationHow: '近 24 小时价格穿过清算密集区就是命中；没命中就写没有命中',
    liquidationHit: '近 24 小时命中 {count} 次清算密集区',
    liquidationNone: '近 24 小时没有命中',
    /* 抽屉第 ⑤ 段的结论行：段标题已经写着「强平判定」，这一行不再重复它（2026-12-09 真机）。 */
    verdictZero: '近 24 小时：0 次',
    bannerPositioningFailed: '持仓读数读不到',
    bannerStaleExtras: '爆仓 / 巨鲸数据偏旧',
    bannerMore: '另有 {count} 项提示',
    bannerAssetNotice: '当前为 ETH 视图',
    bannerRetry: '重试',
    verdictHit: '近 24 小时：{count} 次 · 最大单笔 {max}',
    liquidationVerdictNoHit: '近 24 小时：没有命中',
    liquidationVerdictUnreadable: '近 24 小时：这次没读到判定，说不出有没有命中',
    liquidationVerdictInsufficient: '近 24 小时：成交量那一项不齐，这次不下结论',
    /* 第 ⑥–⑧ 段（2026-12-09）：爆仓历史柱、实时爆仓列表、巨鲸持仓。 */
    anchorLiquidationBars: '爆仓历史柱',
    anchorOrders: '实时爆仓列表',
    anchorWhale: '巨鲸持仓',
    sectionLiquidationBarsHow: '柱子越高说明这一小时被强平的钱越多：红在下、绿在上，同一条美元轴上比',
    sectionOrdersHow: '一行一笔，看最近这一批里金额最大的那些，感受当下的节奏',
    sectionWhaleHow: '按价格档看两头大户的仓位堆在哪；下面是同一批里最大的几笔',
    liquidationBarsPeak: '最高 {value}／桶 · 共 {count} 桶 · {from} → {to}',
    /* 悬停浮层的三段标签（2026-12-09）：时刻 + 空单 + 多单 + 合计。 */
    barsTipShort: '空单爆仓',
    barsTipLong: '多单爆仓',
    barsTipTotal: '合计',
    ordersScope: '最近 100 条 · 单所样本',
    whaleScope: '仅 Hyperliquid 链上样本，非全市场',
    extrasEmpty: '这段时间没有记录',
    sideLong: '多',
    sideShort: '空',
    baseUnit: '枚',
    anchorHeatmap: '清算热力图',
    sectionHeatmapHow: '横着是时间、竖着是价位：颜色越深那一格堆的待清算金额越大，现价上下都看得见',
    heatmapEstimate: '估算 · 非交易所强平数据',
    /* 热力图图例与悬停（2026-12-10 用户「看不懂」）：方向、空格含义、现价、空格读数。 */
    heatmapPriceNow: '现价',
    heatmapLegendPrefix: '待清算',
    heatmapLegendBrighter: '颜色越亮＝该价位的待清算越多',
    heatmapLegendEmpty: '空格＝该价位该小时没有待清算',
    heatmapCellEmpty: '无数据',
    anchorMap: '清算地图',
    sectionMapHow: '一个价位一根柱：柱越高那个价位等着的清算越多；虚线是现价，两条累计线看两边堆得多重',
    mapZoneBelow: '下方最大清算区',
    mapZoneAbove: '上方最大清算区',
    mapLegendLong: '多单累计',
    mapLegendShort: '空单累计',
    mapLeverageNote: '不分杠杆档（源里没有杠杆维度）',
    mapNoStackNote: '每个价位只有一个总额，无法按档叠加',
    unitWan: '万',
    unitYi: '亿',
    mapBarLow: '柱子：小档',
    mapBarMid: '柱子：中档',
    mapBarHigh: '柱子：大档',
    sourceTitle: '口径与来源',
    /* 来源句：只说这次的读数从哪来；估算只提两块（密集带里的清算层、清算地图）——
       爆仓额还没有数据源，不许先写成「已估算」。观测时刻不重复（抽屉头已有）。 */
    sourceVenues: '数据：币安 USDT-M 行情 ／ 0xRouter（估算类已在各图内标注）',
    sourceBands: '成交密集带与清算层是模型估算，不是交易所强平数据'
  },
  positioning: {
    title: '永续持仓与资金费率',
    ratioTitle: '多空比',
    ratioAssetGroup: '多空比看哪个资产',
    ratioHowTo: '三条线一起看：都在 1 之上是多头占优，分岔说明大户和全市场看法不一样',
    ratioWindow: '近 7 天 · 1 小时一点',
    ratioBalance: '1.0',
    ratioOutlierRange: '{series} {ratio} 超出显示范围',
    ratioChartAria: '多空比三条线：大户持仓比、大户账户比、全市场账户比',
    ratioSeries: { topPositions: '大户持仓比', topAccounts: '大户账户比', allAccounts: '全市场账户比' },
    ratioEmpty: '近 7 天没有多空比读数。',
    ratioUnavailable: '多空比这次没读到。',
    ratioRetry: '重试',
    ratioLoading: '正在读取多空比…',
    footprintTitle: '成交密集带',
    footprintAssetGroup: '成交密集带看哪个资产',
    liquidationToggle: '清算层',
    liquidationEstimated: '估算',
    liquidationNote: '模型估算的密集清算价位，不是交易所的强平数据；只当参考，别当事实',
    liquidationNoteLabel: '清算层的口径说明',
    liquidationUnavailable: '清算层这次没读到。',
    liquidationEmpty: '近 7 天没有清算估算档位。',
    footprintWindow: '近 7 天 · 1 小时一根',
    footprintHowTo: '看最粗那一条落在哪个价位：那是这七天成交堆得最多的地方',
    footprintBuy: '主动买',
    footprintSell: '主动卖',
    footprintWidest: '最粗',
    footprintChartAria: '成交密集带：按价格档的主动买与主动卖量，买在右、卖在左',
    footprintEmpty: '近 7 天没有成交密集带读数。',
    footprintUnavailable: '成交密集带这次没读到。',
    footprintRetry: '重试',
    footprintLoading: '正在读取成交密集带…',
    retryCooling: '刚试过，冷却中；三条端点共用 10 次/分钟',
    rateLimited: '被限流了，稍后自动重试；这一分钟把额度让给每小时采集',
    pairTitle: '永续持仓与资金费率 · Binance USDT 永续',
    loading: '正在加载永续持仓与资金费率…',
    empty: '暂无已采集的永续持仓观测值。',
    unavailable: '永续持仓数据暂时不可用。',
    contractMismatch: '这块数据的格式来自另一个版本，这次读不出来。完全退出观潮后重新打开才会恢复——刷新页面不够。',
    observedAt: '观测时间',
    /** 「最新读数」：7 天窗口把读数折进小时点时，真实最新读数比曲线末点更晚（见 `newestReadingAt`）。 */
    newestReading: '最新读数',
    stale: '数据已滞后',
    staleSuffix: ' · {stale}',
    missingValue: '—',
    notional: '持仓名义额',
    /* 外链读屏名里的那条事实：不带「· 8h」——链接指向费率页面本身，不是这次读数的窗口。 */
    fundingFact: '资金费率',
    /* 数值外链的读屏名：可见的那个数必须原样出现在这里（label-in-name），站点名取 `venue`。 */
    entryAria: '{asset} · {fact} {value} · 在 {venue} 查看',
    rateLabel: '资金费率 · 8h',
    oiShort: '持仓',
    rateShort: '费率',
    settledAt: '费率结算于',
    legendLine: '线 = 持仓名义额',
    legendBar: '柱 = 8h 资金费率',
    sourceMissing: '还没有配置来源',
    sourceDisabled: '来源没有启用（{source}）',
    sourceUnreadable: '暂时读不到',
    /** 一格已启用、还在读：行内小状态，和「暂时读不到」分开。 */
    sourceLoading: '正在读取…',
    actionConfigure: '去配置',
    actionEnable: '去启用',
    actionRetry: '再试一次',
    /** 标题行那一颗：这张卡要用的源里有没配好的，就出现（用户 2026-11-11）。 */
    enableData: '启用数据',
    sourceReasonClock: '本机时钟不合法，读数时刻不成立。',
    sourceReasonQuery: '这次请求没有返回结果。',
    sourceReasonLabel: '读出失败的原因',
    // 一条腿读不到时的整句：另半张图照常画，这句只说少了哪条腿、为什么。
    fundingMissingLeg: '{asset} 资金费率历史未知（{reason}）',
    fundingMissingReasons: { 'series-missing': '这次没有读到', 'value-invalid': '读到的值不合契约' },
    change1h: '1h',
    change24h: '24h',
    window7d: '7 天',
    window24h: '24 小时',
    /** The group's accessible name; the visible labels stay on the two options. */
    windowGroup: '时间窗口',
    stateWhy: '依据：持仓 24h {change}，费率 {now}（3 个 8h 周期前 {ago}）',
    states: {
      'deleveraging': '去杠杆 · 多头减仓',
      'short-crowded': '空头拥挤',
      'long-crowded': '多头拥挤',
      'refilling': '杠杆回补 · 未拥挤',
      'neutral': '中性',
      'mixed': '方向分歧'
    },
    liquidationChip: '疑似强平 {asset} {pct} · 量 {multiple}×',
    liquidationChipLong: '疑似多头爆仓 {asset} {pct} · 量 {multiple}×',
    liquidationChipShort: '疑似空头爆仓 {asset} {pct} · 量 {multiple}×',
    // 强平判定的三种说法：脚注区一行，互斥。三句都不用警告色——它们说结论，不是报错。
    liquidationNoteNoHit: '强平判定（近 24 小时）没有命中',
    liquidationNoteUnreadable: '强平判定暂时读不到',
    liquidationNoteInsufficient: '强平判定数据不齐，这次不下结论',
    liquidationHiddenHits: '图上还有 {count} 次疑似爆仓没有标出',
    markLong: '疑似多头爆仓 {pct}',
    markShort: '疑似空头爆仓 {pct}',
    markLongMany: '疑似多头爆仓 ×{count}',
    markShortMany: '疑似空头爆仓 ×{count}',
    signalHover: '{rule}｜窗口 {window}｜{kind}',
    signalKindInferred: '推断值',
    window15m: '15 分钟',
    signalDetailsTitle: '信号读数',
    signalDetailsRule: '规则',
    /** The rule's own words; the internal id never reaches the reader. */
    signalDetailsRuleName: '持仓骤降',
    signalDetailsWindow: '窗口',
    signalDetailsDrop: '持仓降幅',
    signalDetailsVolume: '成交量为均值',
    signalDetailsObservedAt: '观测时间',
    signalDetailsNote: '这是推断值，不是交易所强平数据。',
    /** Four one-look bullets: the popover is a glance, not a document. */
    helpBullets: [
      '线是持仓名义额（1 小时），柱是资金费率（8 小时）；两者都只代表 Binance 一家。',
      '费率转负有两种可能：多头走完，或空头在堆。看持仓是否同向变化才分得清。',
      '标记＝15 分钟内持仓骤降，三条同时成立；它是推断值，不是交易所强平数据。',
      '两条线各自缩放，高低不能直接比；能比的是线末读数与左侧卡片上的数字。'
    ],
    /** The longer notes: opened below the card, never inside the bubble. */
    helpDetailsLabel: '口径说明',
    helpDetails: [
      '只标 15 分钟内的骤降，不标慢慢跌：连续阴跌时没有任何一个 15 分钟桶够得上阈值，所以图上最大的那段常常一个标记都没有。看总量看两条线的高低，看速度才看标记。',
      '标记上的「量 3.4×」是该 15 分钟成交量相对过去 24 小时同长度桶均量的倍数：1× 为平常，门槛 2×。季度展期、大额移仓也会满足那三条。',
      '窗口：7 天把 15 分钟数据折叠成每小时 1 点；24 小时用 15 分钟原生点。',
      '六档判定：持仓 24h ≤ −5% 且费率回落 = 去杠杆；≥ +5% 且费率 < 0 = 空头拥挤；≥ +5% 且费率 > +0.03% = 多头拥挤；≥ +5% 且费率在 0 ~ +0.03% = 杠杆回补；|Δ| < 5% = 中性；其余不给标签。把鼠标放在标签上可以看到该资产的两个依据数字。'
    ],

    noRate: '该时段无费率',
    sourceName: 'Binance Futures Positioning',
    sourceStates: { loading: '加载中', available: '持仓读到了', stale: '持仓偏旧 · 截至 {time}', partial: '持仓读到，费率历史只有一支', empty: '暂无观测值', unavailable: '持仓读不到' },
    manageSettings: '管理 Binance Futures Positioning 设置',
    assets: { btc: 'BTC', eth: 'ETH' },
    /* 两种语言都写站点原名：读屏名里念的也是它，不译。 */
    venue: { binance: 'Binance' },
    paymentDirections: { 'long-pays-short': '多头付费', 'short-pays-long': '空头付费', neutral: '中性' },
    // The brief's small line has ~280px; the full English wording does not fit. Same meaning,
    // same keys; the Chinese values are the full ones because there is nothing shorter to say.
    paymentDirectionsCompact: { 'long-pays-short': '多头付费', 'short-pays-long': '空头付费', neutral: '中性' },
    // The arrow a signed change prints. A glyph in the copy table, not in the component: the two
    // languages may disagree later, and a literal in a card is a word nobody can edit.
    changeArrows: { up: '↑', down: '↓' }
  },
  /**
   * 合约设置（S4）：positioning 四格 + quotes 的 BTC/ETH/纳指三格。
   *
   * 格名与旧屏逐字一致（旧看板模块表里是中文字面量，两语都显示这一串）；
   * 改译属可见变化，另案。`collectionPolicy` / `cellEnabled` / `openSourceConfig`
   * 是通用行控件的文案，句与原产品表逐字一致（旧屏的真实读者句子）。
   */
  settings: {
    loading: '加载中…',
    saveFailed: '保存失败，请重试。',
    saveFailureRetry: '重试',
    businessTabs: { dashboard: '看板' },
    dashboardModuleTitles: { marketState: '市场状态' },
    cells: {
      oi: '永续持仓名义额',
      funding: '资金费率',
      ratio: '多空比',
      liquidation: '清算地图',
      btc: 'BTC',
      eth: 'ETH',
      ndx: '纳指'
    },
    sourceNames: {
      'binance-futures-positioning': '币安合约持仓',
      '0xrouter-futures-long-short-ratio': '合约多空比（0xRouter·备源）',
      '0xrouter-futures-liquidation-map': '合约清算地图（0xRouter，估算）'
    },
    openSourceConfig: '打开 {name} 的配置',
    cellEnabled: { disable: '停用 {cell} 这一格', enable: '启用 {cell} 这一格' },
    collectionPolicy: {
      collectionPreset: '采集预设',
      frequency: '频率',
      builtinCadence: '内置频率',
      builtinCadenceNote: '这个源的采集节奏由产品内置，不能在这里调整。',
      builtinCadenceNoteAria: '内置频率说明',
      manualPresetNoteAria: '采集预设说明',
      notConfigurableAria: '这一行不能修改的说明',
      onDemandValue: '按需读取',
      onDemandNote: '画图时才读取，不需要设置采集节奏。',
      presets: { manual: '手动', balanced: '均衡', frequent: '高频' },
      durationMinutes: '{count} 分钟',
      durationHours: '{count} 小时',
      readoutNextAt: '间隔 {interval} · 约 {time}',
      readoutRunning: '间隔 {interval} · 正在采集',
      readoutNotStarted: '间隔 {interval} · 尚未开始',
      readoutNextUnreadable: '间隔 {interval} · 下次读不到',
      readoutManual: '手动：不自动采集',
      readoutDisabled: '未启用，不采集',
      readoutUnscheduled: '未安排',
      readoutScheduleUnreadable: '这次没读到采集排期，所以间隔和下次都没有显示。',
      presetIntervalsNote: '网页 30 分钟 / RSS 15 分钟 / 接口 10 分钟 / 状态页 2 分钟 / 宏观指标 6 小时；频繁约为均衡的 1/3，最快是状态页每分钟一次。',
      nextIsEstimateNote: '「下次」是推算的，会随任务队列前后浮动，不是承诺时刻；正在采集时不给倒计时。',
      readoutEdgesNote: '手动档只在点按钮或事件驱动时采，没有下次；排期读不到就写读不到，不写 0、也不写从未。'
    }
  },
  signalAnalysis: {
    label: '分析到哪一步',
    states: {
      published: '分析已出，可以在时间轴里看到'
      // 没有 `stopped` 这一行：这一支**直接返回原因句**，外层状态句永远不上屏。
    },
    /** 读者自己在设置里关了自动分析：这句优先于任何运行状态，且不给按钮（卡片没有设置路由）。 */
    offByReader: '你关闭了自动分析，这条信号不会自动分析',
    stoppedReasons: {
      'run-cancelled': '这次运行被取消了',
      'run-superseded': '这次已被更新的一次取代，不用等',
      'run-unrecognized': '这次运行的状态读不出来',
      'run-expired': '这次分析跑过，但已经超过保存期，看不到结果',
      // 平台重启对账（`status: 'stale' + failureCode: 'restart-expired'）：不是事件过时效，也不是超过保存期。
      'restart-expired': '重启后这次分析已过期，没有再补跑。'
    },
    /** 牌子常量（不写账本的那些）自己的表：它们不在时间轴闭集里，账本原因表里也没有它们。 */
    boardReasons: {
      'signal-low-marker-only': '这类情况只在看板标注，不单独分析',
      'signal-readiness-unavailable': '这次没读到数据，还判不了'
    },
    reasonUnknown: '原因没记录'
  },
  triggerStatus: {
    reasons: { 'calendar-unavailable': '日历读不到，先分析一次（本次不含日历事实）', 'significance-confirmed': '数据变化显著，已开始分析', 'significance-below-threshold': '数据无显著变化，本次未分析', 'provider-surprise-confirmed': 'provider 日历的发布显著偏离市场预期（非官方值），已开始分析', 'session-slot-asia': '亚洲盘开盘（08:00）', 'session-slot-europe': '欧洲盘开盘（16:00）', 'session-slot-us': '美洲盘开盘（00:00）', 'invalid-significance-input': '判定输入异常，本次未分析', 'manual-request': '你在界面上手动触发', 'signal-high-triggered': '规则触发，已开始分析', 'signal-medium-triggered': '规则触发，已开始分析', 'market-state-sharp-move': '市场急动，已开始分析', 'market-state-range-break': '价格突破近三日区间，已开始分析', 'market-state-reading-flip': '几条线的走势换成了另一种组合，已开始分析', 'market-state-no-match': '几条线的走势凑不成任何已知组合，已开始分析', 'market-state-weekly': '每周一次的环境判断', 'macro-daily-fallback': '每天一次的环境判断', 'signal-freeze-unavailable': '分析没排上队，这次没有执行', 'signal-batch-oversized': '这次要分析的新闻太多，挤在了一批里没能提交，下一轮会重新分批', 'signal-freeze-job-failed': '分析排上了队，但开始那一刻失败了，这次没有跑成', 'signal-freeze-job-failed-transient': '分析排上了队，但开始那一刻被中断（作业被停或超时），下一轮会再试', 'signal-freeze-job-failed-permanent': '分析排上了队，但开始那一刻失败了（这条新闻的证据建不出来），再试也不会好', 'signal-repeated-failure-backoff': '这条规则连续几次都没跑成，先停下等人工处理；手动跑一次成功即可恢复自动分析', 'signal-window-not-consecutive': '最近三个交易日不连续，这条没分析', 'signal-baseline-insufficient': '常态基线不足 20 个交易日，这条没分析', 'signal-below-baseline': '三日累计没到常态门槛，这次没有自动分析', 'sentiment-story-strong': '新新闻自动交给申猴，已开始分析', 'sentiment-rules-engine': '这条是规则判断得出的，不触发自动分析', 'sentiment-below-magnitude': '量级不到进列表的门槛，不触发自动分析', 'sentiment-magnitude-absent': '这条新闻还没有量级判定，不触发自动分析', 'deep-read-declined': '这条内容不值得深读，没有自动分析', 'sentiment-no-story-key': '这条新闻挑不出实体，无法归并，不单独分析', 'sentiment-stale': '发布超过 3 小时，不再补跑', 'sentiment-before-enabled': '早于自动分析启用的时刻，不补跑', 'sentiment-invalid-time': '发布时间读不出来，本次未分析', 'sentiment-no-judgment': '这条新闻的判定暂时读不到，本次未分析', 'escalated-body-missing': '正文没抓到，已交给深读去取' }
  },
  failureReasons: { 'analysis-author-not-registered': '这次分析的作者还没有登记，分析没有开始。', 'analysis-trigger-ledger-unreadable': '这次没读到触发记录（我们这边读取失败），分析没有继续。请重试。', 'analysis-invalid-output-schema': '这一版没通过校验，具体是哪一处已记在详情里；可以点「重新分析」再跑一次。', 'analysis-invalid-json': '模型返回的不是合法 JSON（可能被截断），本次未发布，请重试。', 'analysis-missing-evidence': '这一版的输出和本次冻结的证据对不上（引用了证据里没有的编号，或正文写法不合规），所以没有发布。可以点「重新分析」再跑一次。', failureAuthor: '{who} 这一版：', failureAuthorUnknown: '这次没记录是谁写的：', 'analysis-provider-not-ready': '分析暂时不可用，这次分析没有开始，请稍后再试。', 'analysis-provider-error': '模型服务返回错误，这次分析没有完成，请稍后重试。', 'analysis-timeout': '模型调用超时，请重试。', 'analysis-empty-answer': '模型这次没有给出回答，请重试。', 'analysis-event-stale': '这条新闻讲的事已经过去很久（超过时效），没有解读、也没有推送。', 'analysis-news-score-below-threshold': '申猴给这条新闻的权重评分不够，后面没有继续解读，也没有推送。', 'analysis-cancelled': '分析被中断（应用关闭或任务取消），请重试。', 'analysis-news-input-missing': '第一问缺少标题和条目 id，这次没有调用模型。', 'analysis-unsafe-output': '这一版结论里有不该出现的内容，没有发布。', 'analysis-insufficient-data': '这次能拿到的证据不够，分析没有做成。', 'analysis-archive-unavailable': '这次要用的原始记录读不到（归档暂不可用），分析没有开始。', 'analysis-prediction-unsupported-condition': '这一版给的条件目前没法按规则核验，分析没有完成。', 'analysis-not-available': '这份分析现在没有可读的结果，可能还没生成，也可能已不在。' }
,
  dogDetail: {
    brandSub1: '观潮 / MacroBay · 合约赌坊 ·',
    brandSub2: '永续持仓量与资金费率',
    brandEnglish: 'PERP COCKPIT',
    factsReading: '读数',
    factsSegments: '· {count} 段',
    verdict24hPrefix: '近 24 小时：',
    verdict24hCount: '{count} 次',
    verdict24hMax: ' · 最大单笔 ',
    onDuty: '盯盘中',
    statusIdle: '未在值班',
    sceneTag: '合约赌坊',
    sceneTagDuty: '合约赌坊 · 值班',
    dogName: '戌狗',
    dogAlt: '戌狗',
    dutyTitle: '本职 · 合约赌坊',
    dutyQuestion: '是在加杠杆还是在去杠杆、谁在付费',
    dutyFundingLabel: '{asset} 资金费率',
    dutyNotionalLabel: '{asset} 持仓名义额',
    dutyNotionalSub: '24h {change}',
    dutyFlowLabel: '钱在怎么动',
    dutyFlowSub: '近段持仓变化',
    dutyLiquidationLabel: '强平判定 · 近 24 小时',
    dutyLiquidationHit: '命中',
    dutyLiquidationNoHit: '没有命中',
    dutyLiquidationUnreadable: '读不到',
    dutyLiquidationInsufficient: '数据不齐',
    dutySignalLong: '多头爆仓',
    dutySignalShort: '空头爆仓',
    stateTag: '− {state}',
    judgeLabel: '强平判定（近 24 小时）',
    range7d: '7天',
    range24h: '24小时',
    mapCaption: '每个价位只有一个总额，无法按档叠加；估算 · 非交易所强平数据',
    mapLeverage: '不分杠杆档（源里没有杠杆维度）',
    mapZoneValue: '{amount} / {price}',
    mapZoneMove: '{pct}',
    heatBandLow: '≤{value}',
    heatBandMid: '{low}–{high}',
    heatBandHigh: '≥{value}',
    barsCaption: '最高 {value} / 桶 · 共 {count} 桶 · {from} → {to}',
    chartOiAria: '持仓名义额：所选窗口内的 BTC 与 ETH 两条曲线',
    chartFundingAria: '资金费率 · 8h：所选窗口内的 BTC 与 ETH 结算点柱',
    chartMapAria: '清算地图：按价位分布的估算清算金额、多空累计线与现价',
    chartHeatAria: '清算热力图：价位档与小时交叉处的估算待清算金额',
    chartBarsAria: '爆仓历史柱：每小时的多单与空单爆仓金额',
    liquidationLayerUnavailable: '清算参考层未配置或读不到',
    loading: '正在读取…',
    latestAnalysis: {
      title: '最近分析结论',
      latestFailed: '最近一次运行失败'
    },
    worklog: {
      title: '工作记录',
      loading: '正在读取工作记录…',
      objectMissing: '对象未提供',
      triggerAi: 'AI 研判',
      triggerRule: '规则触发',
      status: {
        queued: '排队中',
        running: '进行中',
        succeeded: '已完成',
        failed: '失败',
        stopped: '已停止',
        skipped: '已跳过',
        refused: '已拒绝',
        unknown: '未知'
      }
    }
  },
  derivatives: {
    latestAnalysis: {
      emptyTitle: '还没有分析结论',
      emptyReason: '戌狗还没跑过一次分析；下一次触发或资金费率结算点后会出结论。',
      failedTitle: '最近一次分析失败',
      failedReason: '最近一次分析没有产出结论；下一次触发后会再试。',
      unreadableTitle: '分析结论读不到了',
      unreadableExpiredReason: '最近一次结论的正文已超过保留期并被清理，读不到了。',
      unreadableUnknownReason: '最近一次结论的正文存在另一份库里，这里读不到。',
      readErrorTitle: '分析结论没读到',
      readErrorReason: '这次没读到最近的分析结论，可以再试一次。',
      noConclusionTitle: '最近一次分析没有留下结论',
      noConclusionReason: '这次分析跑完了，但没有可读的结论；下一次触发后会再试。'
    },
    worklog: {
      emptyTitle: '这段时间没有工作记录',
      emptyBody: '戌狗跑过的工作会出现在这里',
      errorTitle: '工作记录没读到',
      errorBody: '可以再试一次'
    }
  },
  doghall: {
    triggerLine: '触发来源：{reason}',
    running: '分析进行中…',
    expiredTitle: '正文已过保留期',
    expiredReason: '这条分析的正文已超过保留期（{days} 天）并被清理，读不到了。',
    expiredReasonNoDays: '这条分析的正文已超过保留期并被清理，读不到了。',
    unknownTitle: '正文不在这里',
    unknownReason: '这条分析的正文存在另一份库里，这里读不到。'
  },
  signalStream: {
    dailyReading: '{asset} 永续 · 日常读数',
    dailyReadingSettlement: '{asset} 永续 · 日常读数（结算点完整版）',
    dailyReadFailed: '日常读数 · 读取失败',
    triggerObject: '{asset} 永续 · {trigger}',
    lineWithReason: '{title} · {result} · {reason}',
    unknownReason: '原因未知'
  }
}
