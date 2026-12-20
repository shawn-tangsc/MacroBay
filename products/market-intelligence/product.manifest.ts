import type { ProductManifest, ProductSettingsSectionContribution } from '../../platform/product-manifest'
import { intelligenceAgentCapabilities } from './service/intelligence/agent-capabilities/capabilityCatalog'
import { toManifestRegistrations } from './service/intelligence/agent-capabilities/toManifestRegistrations'
import { marketIntelligenceAgents } from './contracts/productAgents'
import { marketIntelligenceServiceRoutes } from './productServiceRoutes'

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

export const marketIntelligenceProductManifest = {
  id: 'market-intelligence',
  name: { 'zh-CN': '情报模块', 'en-US': 'Market Intelligence' },
  version: '0.5.1',
  description: 'Market intelligence collection, assessment, and workspace.',
  shellContributions: {
    menuPages: [
      {
        id: 'intelligence',
        title: { 'zh-CN': '情报', 'en-US': 'Intelligence' },
        icon: 'radar',
        order: 10,
        // 首页由壳层内置页声明（用户 2026-12-15：首页进通用层），产品不再抢默认落点。
        module: './desktop/pages/intelligence'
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
      { module: './desktop/pages/intelligence/agentHallAvatars' }
    ],
    /* 一次性窗口入口（自动推送带图）：主进程起隐藏窗口把这一版画成海报，不进菜单、不进路由。
       模块必须真实存在，由生成器校验——否则要到出图那一刻才报错，报错只会变成「这次没图」。 */
    windowEntries: [
      { id: 'briefing-poster', module: './desktop/pages/briefing-poster' }
    ],
    /* 平台设置侧不再放本产品的配置（用户 2026-11-11）。设置抽屉壳已归
       capabilities/settings-hub（用户 2026-12-19），产品不再声明任何 settingsDrawer 菜单；
       settingsSections 保持空，平台仍按注册数据驱动。 */
    settingsSections: [] as readonly ProductSettingsSectionContribution[],
  },
  serviceRoutes: marketIntelligenceServiceRoutes,
  capabilities: [
    'briefing',
    'derivatives',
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
  agents: marketIntelligenceAgents,
  productAgentTools: toManifestRegistrations(intelligenceAgentCapabilities)
} as const satisfies ProductManifest
