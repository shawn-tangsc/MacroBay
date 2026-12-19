/**
 * briefing 能力（卯兔 · 日报社）的公开入口。
 *
 * 迁移中（S8 / W5 设置批）：已搬入的能力包声明、日报域契约（语言 / 生成策略 / 期次）、
 * 日报 AI 设置形状与日报设置屏（仅渲染层，经 `ui/index.ts` 转出）。
 * 运行时入口不导出 `.tsx` / CSS；产品与平台只经这个入口取纯类型、常量与纯函数（G3）。
 */
export type { DailyBriefingAiSettings, DailyBriefingAiSettingsPatch } from './schema/dailyBriefingAiSettings'
export {
  applyDailyBriefingAiSettingsPatch,
  createDefaultDailyBriefingAiSettings,
  dailyBriefingAiSettingsPolicy,
  normalizeDailyBriefingAiSettings
} from './schema/dailyBriefingAiSettings'

/* 日报域契约：产品 `contracts/dailyBriefing*` 只转发这一份，不保留第二份定义。 */
export {
  DEFAULT_PERIOD_ID,
  dailyBriefingGenerationGrid,
  dailyBriefingGenerationPolicy,
  dailyBriefingGenerationTimes,
  dailyBriefingPolicy,
  isDailyBriefingGenerationTime,
  isDailyBriefingWindowHours,
  type DailyBriefingWindowHours
} from './contracts/dailyBriefingPolicy'
export { isDailyBriefingLocale, type DailyBriefingLocale } from './contracts/dailyBriefingLocale'
export {
  briefingPeriodConflict,
  briefingPeriodDraftIssue,
  briefingPeriodTriple,
  createDefaultBriefingPeriod,
  type BriefingPeriod,
  type BriefingPeriodDraft,
  type BriefingPeriodDraftIssue,
  type BriefingPeriodOrigin
} from './contracts/dailyBriefingPeriod'

/* 包声明（身份行与 manifest）。 */
export {
  BRIEFING_RABBIT_AGENT_ID,
  briefingAgentDeclarations,
  briefingCapabilityManifest,
  type BriefingAgentDeclaration,
  type BriefingCapabilityManifest,
  type BriefingSettingDeclaration
} from './capability.manifest'
