/**
 * derivatives 的**渲染层入口**：驾驶舱（合约卡面与抽屉）的组件、纯模型与文案类型。
 *
 * 只给渲染层：主进程 import `@capabilities/<name>/ui` 会被 `electron.vite.config.ts` 的守卫直接拦下。
 * 跨根引用只走这个目录入口，不深引包内文件（G3）。
 */
export * from './cockpit/cockpitCardApply'
export * from './cockpit/cockpitCardData'
export * from './cockpit/CockpitCard'
export * from './cockpit/CockpitCardSlot'
export * from './cockpit/CockpitDrawerDials'
export * from './cockpit/cockpitCardSources'
export * from './cockpit/CockpitDrawerExtras'
export * from './cockpit/CockpitLiquidationBars'
export * from './cockpit/CockpitLiquidationHeatmap'
export * from './cockpit/cockpitCardStatusTone'
export * from './shared/cardSourceStatusTone'
export * from './runtime'
export * from './cockpit/cockpitCardRender'
export * from './cockpit/cockpitStaticRender'
export * from './positioning/positioningRatioModel'
export * from './cockpit/cockpitCardPolicy'
export * from './cockpit/cockpitDialGeometry'
export * from './cockpit/cockpitDialMath'
export * from './cockpit/cockpitExtraData'
export * from './cockpit/cockpitExtrasFormat'
export * from './cockpit/cockpitSectionTone'
export * from './cockpit/cockpitText'
export * from './cockpit/cockpitTrace'
export * from './cockpit/cockpitVerdictLine'

/* 合约域契约（纯类型、常量、纯函数）。渲染层从**这个**入口取，不取运行时入口：
 * 运行时入口会带 node-only 的采集与 SQLite 存储，渲染层 bundle 一旦碰到就编译失败。 */
export * from '../contracts/footprintDensity'
export * from '../contracts/longShortRatio'
export * from '../contracts/liquidationMapReference'
export * from '../contracts/cockpitRisk'
export * from '../contracts/openInterestHistory'
export * from '../contracts/openInterestPositioning'
export * from '../contracts/fundingRateHistoryContracts'
/* 合约三只弧表的刻度表：渲染层画表与主进程口径检查读同一份。 */
export * from '../contracts/cockpitDialScales'
/* 读数模型（页面与驾驶舱共用）：只有纯函数与状态形状，没有取数。 */
export * from '../model/dashboardFundingRateHistoryModel'
export * from '../model/dashboardOpenInterestModel'
export * from '../model/dashboardPositioningSourceState'
/* 按需读的请求预算与合并键：三个读数 hook 共用一台合并器，一处定义。 */
export * from './read/futuresCrowdingReadGate'
export * from './read/readRuntime'
export * from './read/useDashboardRatio'
export * from './read/useDashboardFootprint'
export * from './read/useDashboardLiquidationOverlay'
