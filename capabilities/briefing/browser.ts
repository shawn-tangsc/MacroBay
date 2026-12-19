/**
 * briefing 的浏览器安全纯值入口（渲染层与主进程共用的契约 / 纯函数 / 文案）。
 *
 * 不含任何 node-only 模块；产品旧转发壳在能力层允许 `briefing/browser` 后改指向这里。
 * 只 re-export 纯契约与纯函数，不 import 运行时入口或任何 node 服务。
 */
export * from './contracts/dailyBriefing'
export * from './contracts/dailyBriefingPeriod'
export * from './contracts/dailyBriefingDataGroups'
export * from './contracts/dailyBriefingFormat'
export * from './contracts/dailyBriefingGenerationWindow'
export * from './contracts/dailyBriefingMacroValueText'
export * from './contracts/dailyBriefingMarkdown'
export * from './contracts/dailyBriefingRowFigures'
export * from './contracts/dailyBriefingSession'
export * from './contracts/dailyBriefing/periodId'
export type { DailyBriefingAiSettings, DailyBriefingAiSettingsPatch } from './schema/dailyBriefingAiSettings'
export {
  applyDailyBriefingAiSettingsPatch,
  createDefaultDailyBriefingAiSettings,
  dailyBriefingAiSettingsPolicy,
  normalizeDailyBriefingAiSettings
} from './schema/dailyBriefingAiSettings'
