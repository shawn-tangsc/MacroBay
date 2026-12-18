/**
 * briefing 能力（卯兔 · 日报社）的公开入口。
 *
 * 迁移中：先放已从 data-sources 归位的日报域文件；能力 manifest 与 lead agent 后补。
 */
export type { DailyBriefingAiSettings, DailyBriefingAiSettingsPatch } from './schema/dailyBriefingAiSettings'
export {
  applyDailyBriefingAiSettingsPatch,
  createDefaultDailyBriefingAiSettings,
  dailyBriefingAiSettingsPolicy,
  normalizeDailyBriefingAiSettings
} from './schema/dailyBriefingAiSettings'
