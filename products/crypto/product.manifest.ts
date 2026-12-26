import type { ProductManifest, ProductSettingsSectionContribution } from '../../platform/product-manifest'
import { marketIntelligenceAgents } from './contracts/productAgents'
import { marketIntelligenceServiceRoutes } from './contracts/productServiceRoutes'
import { roosterAnalysisServiceRoutes } from './desktop/shared/rooster/roosterServiceRoutes'

/**
 * How long the same rule's notifications stay one record: two hours.
 *
 * Two things this number is **not**: it is not an analysis cooldown (no analysis-path reader ever
 * looked at it — a rule may well run again fifteen minutes later, forced by its bucket and the
 * ledger key), and it is not a quota (the event line's 48 a day / 12 an hour is).
 *
 * Two hours is the outer bound of one liquidation cascade in a single direction: past it, the same
 * rule speaking again is a new event that deserves a new notification instead of a second count on
 * the old one. A strict severity upgrade is delivered again inside the window regardless — the
 * platform owns that exception, so a merge never swallows "it got worse".
 *
 * Declared here because this is where it is spent (`conditionWindowMs` below). It used to live in
 * `moduleSignalPolicy` as `intradayCooldownMs`, where it read like a gate the analysis path honoured.
 */
export const moduleSignalNotificationMergeWindowMs = 2 * 60 * 60 * 1_000

export const cryptoProductManifest = {
  id: 'crypto',
  /**
   * 通知事件、批准表、producer claims 与文案键仍用旧命名空间（签署表不可动，旧通知记录不迁移）。
   * 平台只在这组通知身份上用这个命名空间；产品身份与目录是 `crypto`。
   */
  notificationNamespace: 'market-intelligence',
  name: { 'zh-CN': '数字货币', 'en-US': 'Crypto' },
  version: '0.5.2',
  description: 'Market intelligence collection, assessment, and workspace.',
  shellContributions: {
    menuPages: [
      {
        id: 'intelligence',
        title: { 'zh-CN': '数字货币', 'en-US': 'Crypto' },
        icon: 'radar',
        order: 10,
        // 首页由壳层内置页声明（用户 2026-12-15：首页进通用层），产品不再抢默认落点。
        module: './desktop/pages/intelligence'
      },
      {
        // 戌狗 · 合约驾驶舱详情页（2026-12-22）：路由级新页面，与抽屉共用同一份内容。
        // 隐藏页：不进左侧主菜单，只由首页戌狗节点按 capabilityId 打开（用户 2026-12-22 定）。
        id: 'perp-cockpit',
        title: { 'zh-CN': '戌狗 · 合约驾驶舱', 'en-US': 'Dog · Contract Cockpit' },
        icon: 'chart-candlestick',
        order: 20,
        hidden: true,
        capabilityId: 'derivatives',
        module: './desktop/pages/perp-cockpit'
      },
      {
        // 申猴 · 情报黑市（2026-12-22）：静态页路由入口，与殿里抽屉共用同一份 BazaarScreen。
        // 隐藏页：不进左侧主菜单/「打开页面」菜单/默认落点，只由首页申猴节点按 capabilityId 打开。
        id: 'intelligence-bazaar',
        title: { 'zh-CN': '申猴 · 情报黑市', 'en-US': 'Monkey · Intelligence Bazaar' },
        icon: 'radar',
        order: 30,
        hidden: true,
        capabilityId: 'intelligence',
        module: './desktop/pages/intelligence-bazaar'
      },
      {
        // 巳蛇 · 新闻编辑部（2026-12-23 用户 03:04 纠正入口）：首页十二生肖图点巳蛇节点打开隐藏页，
        // 不进左侧主菜单/「打开页面」菜单/默认落点；殿里头像抽屉保留为第二宿主。
        id: 'we-media-newsroom',
        title: { 'zh-CN': '巳蛇 · 新闻编辑部', 'en-US': 'Snake · Newsroom' },
        icon: 'scroll-text',
        order: 50,
        hidden: true,
        capabilityId: 'we-media',
        module: './desktop/pages/we-media-newsroom'
      },
      {
        // 丑牛 · 事件工作台（2026-12-23 用户定）：完整工作台，页签页与殿里 full 抽屉共用同一份内容；
        // 隐藏页只由首页丑牛节点按 capabilityId 打开。
        id: 'ox-workbench',
        title: { 'zh-CN': '丑牛 · 事件工作台', 'en-US': 'Ox · Event Workbench' },
        icon: 'activity',
        order: 55,
        hidden: true,
        capabilityId: 'event-watch',
        module: './desktop/pages/ox-workbench'
      },
      {
        // 辰龙 · 事件工作台（2026-12-24 用户定）：整页静态版式，后续逐块接真实读口；
        // 隐藏页只由首页辰龙节点按 capabilityId 打开（辰龙仍属 macro-research）。
        id: 'dragon-workbench',
        title: { 'zh-CN': '辰龙 · 事件工作台', 'en-US': 'Dragon · Event Workbench' },
        icon: 'chart-candlestick',
        order: 60,
        hidden: true,
        capabilityId: 'macro-research',
        module: './desktop/pages/dragon-workbench'
      },
      {
        // 酉鸡 · 完整分析（2026-12-26 用户定）：唯一主入口 = 首页十二生肖殿酉鸡头像/节点。
        // 隐藏页：不进左侧主菜单 /「打开页面」/ 默认落点；往期定调是同一隐藏页内的视图。
        id: 'rooster-analysis',
        title: { 'zh-CN': '酉鸡 · 完整分析', 'en-US': 'Rooster · Full analysis' },
        icon: 'chart-candlestick',
        order: 65,
        hidden: true,
        capabilityId: 'market-open',
        module: './desktop/pages/rooster-analysis'
      },
      {
        // 行情 K 线图表模块的测试菜单承载页（用户 2026-12-26 定）：先挂 test 菜单引入，
        // 页面组件归 market-watch，产品侧只留这层薄壳；转正式入口只改这条菜单注册。
        id: 'market-kline-test',
        title: { 'zh-CN': '测试 · 行情 K 线', 'en-US': 'Test · Market K-line' },
        icon: 'chart-candlestick',
        order: 70,
        module: './desktop/pages/market-kline-test'
      }
    ],
    /* 首页真实模式的页头动作（§9.12，用户 2026-12-18 真机）：立即分析 + 生成帖子。
       壳只给位置、不给业务 props；组件自己接产品 IPC，运行态与看板同一个派生。 */
    homeHeaderActions: [
      { id: 'home-actions', module: './desktop/home/homeHeaderActions', export: 'HomeHeaderActions', order: 10 }
    ],
    /* 渲染层启动模块（§11.1.2 ⑧）：首页是壳内置页，冷启动不会加载产品页；
       头像 URL 注册必须在首帧前由壳统一求值，否则首次启动首页 14 席全是色环。 */
    rendererBootModules: [
      { module: './desktop/shared/agentHallDetailModules' }
    ],
    /* 平台设置侧不再放本产品的配置（用户 2026-11-11）。设置抽屉壳已归
       capabilities/settings-hub（用户 2026-12-19），产品不再声明任何 settingsDrawer 菜单；
       settingsSections 保持空，平台仍按注册数据驱动。 */
    settingsSections: [] as readonly ProductSettingsSectionContribution[],
  },
  serviceRoutes: [...marketIntelligenceServiceRoutes, ...roosterAnalysisServiceRoutes],
  capabilities: [
    'briefing',
    'derivatives',
    'event-trade',
    'event-watch',
    'funds-ledger',
    'intelligence',
    'macro-research',
    'market-open',
    'market-watch',
    'retrospect',
    'sentiment',
    'trading-desk',
    'we-media'
  ],
  agents: marketIntelligenceAgents
} as const satisfies ProductManifest
