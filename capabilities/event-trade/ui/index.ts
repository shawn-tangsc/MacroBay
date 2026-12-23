/**
 * 事件交易（辰龙 · 事件驱动策略师）渲染层公开入口。
 * 第一阶段：静态版式；后续在此转出真实读口 client 与状态组件。
 */
export { DragonWorkbenchPageEntry } from './workbench/DragonWorkbenchPageEntry'
export { DragonWorkbenchStaticView } from './workbench/DragonWorkbenchStaticView'
export { EventTradeConclusionCard } from './home/EventTradeConclusionCard'
export { createEventTradeClient, eventTradeClient } from './read/eventTradeClient'
