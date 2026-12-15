import type { PositioningState } from '../../../../contracts/openInterestPositioning'
import type { DashboardFundingRateHistoryMissingReason } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'

export type PositioningPanelText = Readonly<{
  pairTitle: string
  loading: string
  empty: string
  unavailable: string
  /** 形状/版本不符时的唯一出路（完全退出后重开）；这一种不给重试按钮。 */
  contractMismatch: string
  observedAt: string
  /** 「最新读数」：7 天窗口的折叠点比真实最新读数早，卡面在两段不同时写第二段。 */
  newestReading: string
  stale: string
  /** " · {stale}" appended after the observed instant; the separator is punctuation, so it is per language. */
  staleSuffix: string
  missingValue: string
  notional: string
  /**
   * 外链读屏名里那条事实：资金费率。**不带「· 8h」**——那个后缀说的是这次读数的窗口，
   * 而链接指向的是费率页面本身（不能借 `rateLabel`）。
   */
  fundingFact: string
  /**
   * 数值外链的读屏名模板（用户 2026-11-27）：`{asset} · {fact} {value} · 在 {venue} 查看`。
   * `{value}` 必须是可见的那个数（label-in-name），`{venue}` 取下面 `venue` 里那一条，不写字面站名。
   */
  entryAria: string
  rateLabel: string
  /* 多空比一行（2026-12-07）：标题 / 窗口 / 1.0 平衡线 / 三条图例 / 图的可访问名 / 两句话。 */
  ratioTitle: string
  /** 行头那句「怎么看」：与足迹图同一套规格，两行不许一半有一半没有。 */
  ratioHowTo: string
  /** 资产切换那一组的读屏名（与足迹图同一形态）。 */
  ratioAssetGroup: string
  ratioWindow: string
  ratioBalance: string
  ratioChartAria: string
  ratioSeries: Readonly<{ topPositions: string; topAccounts: string; allAccounts: string }>
  ratioEmpty: string
  ratioUnavailable: string
  ratioRetry: string
  ratioLoading: string
  /* 足迹图一行（2026-12-07）：标题 / 资产切换 / 窗口 / 「怎么看」 / 买·卖 / 最粗带 / 两句话。 */
  footprintTitle: string
  /** 资产切换那一组的读屏名（图只画一个资产，BTC/ETH 是读者当场切的）。 */
  footprintAssetGroup: string
  footprintWindow: string
  footprintHowTo: string
  footprintBuy: string
  footprintSell: string
  footprintWidest: string
  footprintChartAria: string
  footprintEmpty: string
  footprintUnavailable: string
  footprintRetry: string
  footprintLoading: string
  /** 重试按钮在冷却期里的那句话（额度三条端点共用，连点会把 10 次/60 秒打光）。 */
  retryCooling: string
  /** 越界尖点的悬停说明（`{series}` / `{ratio}` 两个占位）：可见文案零字面量。 */
  ratioOutlierRange: string
  /** 被限流（http-429）的那句：与「没读到」分开，它说的是「等一下再来」，不是数据坏了。 */
  rateLimited: string
  /* 清算参考层（2026-12-07）：估算层，默认关；标签必须带「估算」。 */
  liquidationToggle: string
  liquidationEstimated: string
  /** 打开后的口径说明（模型估算、非交易所强平数据），收进 ⓘ 不铺在行头。 */
  liquidationNote: string
  liquidationNoteLabel: string
  liquidationUnavailable: string
  liquidationEmpty: string
  oiShort: string
  rateShort: string
  settledAt: string
  legendLine: string
  legendBar: string
  /** 这张卡的源名：未启用时要点名（规范 §五之二）。 */
  sourceName: string
  /**
   * 三态各一句（规范 2026-11-11）：未配置 → 未启用 → 读不到，互不冒充。
   * 未启用那句带 `{source}`，由调用点填源名。
   */
  sourceMissing: string
  sourceDisabled: string
  sourceUnreadable: string
  /**
   * 一格已启用、这一次还在读（2026-12-14）：行内小状态。
   * 与 `sourceUnreadable`（暂时读不到）必须分开——一个说「在等」，一个说「没等到」。
   */
  sourceLoading: string
  /** 每格一颗主动作（文案表里留着；卡面只在标题行给一颗，见下）。 */
  actionConfigure: string
  actionEnable: string
  actionRetry: string
  /** 标题行那一颗：这张卡要用的源里有没配好的就出现（用户 2026-11-11）。 */
  enableData: string
  /** 读不到时 ⓘ 里的原因；形状/版本不符复用 `contractMismatch`。 */
  sourceReasonClock: string
  sourceReasonQuery: string
  sourceReasonLabel: string
  /** 一条资金费率历史读不到时的整句：`{asset}` 与 `{reason}` 由调用点填。 */
  fundingMissingLeg: string
  /** 缺的原因各一句；两句不许混成一句，读者据此决定要不要再等。 */
  fundingMissingReasons: Readonly<Record<DashboardFundingRateHistoryMissingReason, string>>
  assets: Readonly<Record<'btc' | 'eth', string>>
  /** 外链去哪家：两种语言都写站点原名（读屏名里念的也是它）。 */
  venue: Readonly<{ binance: string }>
  paymentDirections: Readonly<Record<'long-pays-short' | 'short-pays-long' | 'neutral', string>>
  change1h: string
  change24h: string
  window7d: string
  window24h: string
  states: Readonly<Record<PositioningState, string>>
  stateWhy: string
  liquidationChip: string
  /** 按方向分叉的牌子：“强平”分不出多头还是空头，读者会做反动作。 */
  liquidationChipLong: string
  liquidationChipShort: string
  /**
   * 强平判定的三种说法，卡面脚注区一行，互斥、同位置只出现一句。
   * 三句都不许用警告色：它们说的是判定的结论，不是「我们出错了」的警报。
   */
  liquidationNoteNoHit: string
  liquidationNoteUnreadable: string
  liquidationNoteInsufficient: string
  /**
   * 图上画不下、只报个数的那一行；只在真的截断时出现。
   *
   * 用「爆仓」不用「强平」：这张卡里「强平」是规则名（「强平判定…没有命中」），而牌子写的是
   * 「疑似多头爆仓」——同一件事必须同一个名字。保留「疑似」：它只是计数，不该比牌子更肯定。
   */
  liquidationHiddenHits: string
  /** 图上的标记牌：一条写方向 + 价格变化；同向成簇写 ×N；混向不写方向。 */
  markLong: string
  markShort: string
  markLongMany: string
  markShortMany: string
  /** The module rule's chip: what it says, and what its own hover line is made of. */
  signalHover: string
  signalKindInferred: string
  /** The chip's hover line names the window it judges; the rule reads one closed 15-minute bucket. */
  window15m: string
  /** The dialog behind the chip: every label in it. Opening costs nothing. */
  signalDetailsTitle: string
  signalDetailsRule: string
  /** The rule's own words. The internal id never reaches the card. */
  signalDetailsRuleName: string
  signalDetailsWindow: string
  signalDetailsDrop: string
  signalDetailsVolume: string
  signalDetailsObservedAt: string
  signalDetailsNote: string
  /** The popover's four one-look bullets; each one is a point, not a paragraph. */
  helpBullets: readonly string[]
  /** The entry beside the title that opens the longer notes below the card. */
  helpDetailsLabel: string
  helpDetails: readonly string[]
  noRate: string
}>
