/**
 * 卡面文案的类型（形状来自 `productText.pages.intelligence.portal.dashboard.cockpit`）。
 * 具体句子只在那张表里，组件里一个字面量都不许有。
 */
export type CockpitCardText = Readonly<{
  title: string
  /** 卡头卡名：**纯模块名**（徽记自带生肖名，卡头再带一遍就是重复）。 */
  cardName: string
  /** 卡头那颗 ⓘ 的可访问名与它说的那句口径（描述性文字进浮层）。 */
  cardInfoAria: string
  cardInfo: string
  assetBtc: string
  assetEth: string
  /** 卡头 OBS 行前缀（`OBS` 三个字母在英文里也是它，一并走表）。 */
  obsPrefix: string
  /** 没有数据源的那几格统一写这一句，不许编数。 */
  notConnected: string
  /**
   * 这一格/这一源**不能用**时的三句（2026-12-15）：没配置 / 没启用 / 没读到。
   *
   * 2026-12-15 之前三态与「读失败」在卡面都写「未接」——读者分不出该去开开关、还是明天再看
   * （质量红线：「没有」和「拿不到」必须区分）。
   */
  cellMissing: string
  cellDisabled: string
  cellUnreadable: string
  /** 这一格没启用时那句点名源的话（`{source}` 由 `fundingSourceName` 填）。 */
  sourceDisabled: string
  /** 费率那一格的源名（单所口径：Binance USDT-M 永续）。 */
  fundingSourceName: string
  /** 费率正在读：与「未接」分开，读者知道是在等。 */
  fundingLoading: string
  /** 费率读到了、这段时间确实没有结算点：与「拿不到」分开。 */
  fundingEmpty: string
  /**
   * 清算正在回落现取时，中表那格写这一句（2026-12-14）：与 `notConnected`（拿不到）分开。
   * 库优先、库空才现取；现取的那一刻读者要知道「在等」，不是「坏了」。
   *
   * **必填**：以前是可选项、缺了退回「未接」，读者会把「还在读」看成「拿不到」——装配缺文案
   * 应当在编译期炸掉，不许在屏上撒谎。
   */
  liquidationLoading: string
  dialFlow: string
  flowSubNotConnected: string
  /** 左表副行只给方向词（用户 2026-12-09：不要再带「爆仓 未接」那段）。 */
  flowIn: string
  flowOut: string
  flowFlat: string
  dialRisk: string
  dialRemaining: string
  /** 现价取自库里旧快照时的时刻前缀：`数据 09:45`。 */
  /** 兜底渲染时的显式标记：`样例值`。 */
  sampleValuesNote: string
  snapshotAsOf: string
  range7d: string
  /** 持仓变化那一行的窗口前缀（固定 24 小时，不是近 7 日）。 */
  deltaWindow: string
  funding: string
  ratios: string
  ratioTopAccounts: string
  ratioAllAccounts: string
  ratioTopPositions: string
  railNotConnected: string
  /** 卡头入口的可访问名（整行可点，读屏要念清它打开的是什么）。 */
  openAria: string
}>

/** 抽屉自己的文案（第 1 阶段只要标题、入口名与页头两段）。 */
export type CockpitDrawerText = Readonly<{
  title: string
  /** 页头第二行 meta：读数时刻 + 段数（同一事实只出现一次，2026-12-09）。 */
  headerMeta: string
  /** 没有读数时刻时的降级写法：只写段数。 */
  headerMetaNoTime: string
  assetBtc: string
  assetEth: string
  assetLabel: string
  asOfLabel: string
  entry: string
  /** 锚点导航的可访问名 + 五个锚点文字（顺序＝用户点名的顺序）。 */
  navLabel: string
  /** 锚点条的短标签（2–4 字）：段标题仍是完整措辞，导航条单行放得下。 */
  nav: Readonly<{
    dials: string; map: string; heatmap: string; liquidation: string; liquidations: string
    orders: string; series: string; ratios: string; footprint: string; whales: string
  }>
  anchorDials: string
  /** 三只表各自的表名：与卡面同一句话（`cockpit.dialFlow` 等），不另起措辞。 */
  dialFlow: string
  dialRisk: string
  dialRemaining: string
  /** 中表量程那句话：`量程 ±3%`（值由 view 给，不写死）。 */
  dialRange: string
  /** 现价取自库里旧快照时的时刻前缀：`数据 09:45`。 */
  snapshotAsOf: string
  /** 段级状态灯的句子（按原因分，2026-12-10）。 */
  sectionLightOk: string
  sectionLightWarn: string
  sectionLightBad: string
  sectionLightDisabled: string
  sectionLightEmpty: string
  sectionLightAbsent: string
  sectionLightLoading: string
  /** 抽屉页头那颗灯的分级句子。 */
  drawerLightOk: string
  drawerLightBad: string
  drawerLightGaps: string
  drawerLightAllMuted: string
  /** 列段名时的分隔符（中文顿号 / 英文逗号）。 */
  sectionNameSeparator: string
  anchorSeries: string
  anchorRatios: string
  anchorFootprint: string
  anchorLiquidation: string
  /** 五块的小标题与「怎么看」（措辞沿用页面上那几句，不新写）。 */
  sectionDials: string
  sectionSeries: string
  sectionSeriesHow: string
  sectionRatiosHow: string
  sectionFootprintHow: string
  sectionLiquidationHow: string
  liquidationHit: string
  liquidationNone: string
  /**
   * 第 ⑤ 段的结论行（三种结果分开）：段标题已经写着「强平判定」，这三句**不许再带那四个字**，
   * 否则真机上就是「强平判定 / 强平判定（近 24 小时）没有命中」两行说同一件事（2026-12-09）。
   */
  liquidationVerdictNoHit: string
  /** 强平判定行：只给数与短标签，不写句子（用户 2026-12-09）。 */
  verdictZero: string
  /** 顶部横幅（用户 2026-12-09）：只在有特别事项时出现。 */
  bannerPositioningFailed: string
  bannerStaleExtras: string
  bannerMore: string
  bannerAssetNotice: string
  bannerRetry: string
  verdictHit: string
  liquidationVerdictUnreadable: string
  liquidationVerdictInsufficient: string
  /** 第 ⑥–⑧ 段：爆仓历史柱、实时爆仓列表、巨鲸持仓（2026-12-09）。 */
  anchorLiquidationBars: string
  anchorOrders: string
  anchorWhale: string
  sectionLiquidationBarsHow: string
  sectionOrdersHow: string
  sectionWhaleHow: string
  /** 柱图脚下那句：峰值与桶数，两个数都由数据算出来，不写死。 */
  liquidationBarsPeak: string
  /** 悬停浮层的三段标签：空单爆仓 / 多单爆仓 / 合计（值由数据填）。 */
  barsTipShort: string
  barsTipLong: string
  barsTipTotal: string
  /** 口径限制，写在块头，不写进每一行。 */
  ordersScope: string
  whaleScope: string
  /** 「确实是空的」与「读不到」是两种话，不许合并。 */
  extrasEmpty: string
  sideLong: string
  sideShort: string
  baseUnit: string
  /** 第 ⑨ 段：清算热力图（2026-12-09，用户点名）。 */
  anchorHeatmap: string
  sectionHeatmapHow: string
  /** 图内固定标注：这是模型估算，不是交易所强平数据。 */
  heatmapEstimate: string
  /** 热力图图例与悬停（2026-12-10）：现价、三档前缀、方向说明、空格含义、空格读数。 */
  heatmapPriceNow: string
  heatmapLegendPrefix: string
  heatmapLegendBrighter: string
  heatmapLegendEmpty: string
  heatmapCellEmpty: string
  /** 第 ⑩ 段：清算地图（2026-12-09，用户点名）。 */
  anchorMap: string
  sectionMapHow: string
  mapZoneBelow: string
  mapZoneAbove: string
  mapLegendLong: string
  mapLegendShort: string
  mapLeverageNote: string
  /** 柱三档的图例文案（金额区间由数据填进去）。 */
  unitWan: string
  unitYi: string
  mapNoStackNote: string
  mapBarLow: string
  mapBarMid: string
  mapBarHigh: string
  anchorFunding: string
  notConnected: string
  sourceTitle: string
  /** 数据从哪来（一句话）；估算只提两块，不写爆仓额。 */
  sourceVenues: string
  sourceBands: string
}>
