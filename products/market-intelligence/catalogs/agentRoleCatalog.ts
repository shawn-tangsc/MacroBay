/**
 * 产品侧角色视图（C8）：**不含第二份角色数据表**。
 *
 * 22 行角色的元数据由各能力包 `agents/roles.ts` 携带，经 `@capabilities/<pkg>` 公开入口导出；
 * 这里只按旧表的顺序聚合与派生查询，供产品装配、分析编排、通知署名与构建脚本使用。
 * 旧的产品 `contracts/agentRoles.ts` 已删除；新增/修改角色只改对应能力包。
 */
import type { SessionProfile } from '@capabilities/shared-contracts'
import { capabilityAnalysisRoleProjection } from '@capabilities/generated/capabilityAnalysisRoleProjection'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import { createAnalysisRoleResolver } from '@platform/ai/analysis-run/run/role'
import { sessionOpenProfile } from '@capabilities/market-open'
import { calendarEventProfile, CALENDAR_QUESTION_FAMILIES } from '@capabilities/event-watch/browser'
import { ustRatesProfile } from '@capabilities/macro-research'
import { marketStateProfile, marketStateWeeklyProfile } from '@capabilities/market-watch'
import { capitalProfile, capitalQuietProfile } from '@capabilities/funds-ledger/browser'
import { fearGreedProfile } from '@capabilities/sentiment/browser'
import { positioningProfile } from '@capabilities/derivatives/browser'
import {
  configureSessionProfiles,
  configuredSessionProfileIdForRun,
  configuredSessionProfileIdOf,
  configuredSessionProfileOf,
  configuredSessionProfiles,
  sessionProfileMappingsFromContributions,
  sessionProfilesFromContributions
} from '@platform/ai/analysis-run/run/sessionProfiles'
import { analysisTriggerSourcePolicy } from './analysisTriggerSourcePolicy'
import { agentRoles, allAgentRoles, type AgentRole } from './agentRoleRows'

export { agentRoles, allAgentRoles, type AgentRole }

/**
 * 分析运行的生肖作者解析：roles 表与能力触发投影的唯一注入处。
 * 机制在平台 `run/role`，产品角色目录只负责提供角色行与日历发布的旧排序规则。
 */
const analysisRoleResolver = createAnalysisRoleResolver({
  roles: agentRoles,
  projection: capabilityAnalysisRoleProjection,
  moduleBeforeSignal: ['macro-calendar']
})

export const analysisAuthorZodiacKeys = analysisRoleResolver.authorZodiacKeys
export const analysisModuleZodiac = analysisRoleResolver.moduleZodiac
export const analysisRoleForZodiacKey = analysisRoleResolver.roleForZodiacKey
export const analysisRoleForTrigger = analysisRoleResolver.roleForTrigger
export type { AnalysisAuthorRole } from '@platform/ai/analysis-run/run/role'

/**
 * 会话档位聚合：各能力 `dialogue` 声明提供 profile 对象，平台 `run/sessionProfiles` 建档位表；
 * 这里只保留产品选档映射（生肖键、两条例外触发前缀）并注入一次。
 */
const sessionProfileObjects = sessionProfilesFromContributions(
  capabilityAnalysisHookContributions
)
const collectedDialogueMappings = sessionProfileMappingsFromContributions(
  capabilityAnalysisHookContributions
)
configureSessionProfiles({
  profiles: Object.values(sessionProfileObjects),
  mappings: {
    triggerKeyProfilePrefixes: [
      { prefix: 'signal.ust-rates.', profileId: 'ust-rates' },
      { prefix: analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix, profileId: 'market-state-weekly' },
      ...collectedDialogueMappings.triggerKeyProfilePrefixes
    ],
    zodiacProfile: [
      { zodiacKey: 'scheduledOpen', profileId: 'session-open' },
      { zodiacKey: 'macro-calendar', profileId: 'calendar-event' },
      { zodiacKey: 'calendarBroadcast', profileId: 'calendar-event' },
      { zodiacKey: 'ust-rates', profileId: 'ust-rates' },
      { zodiacKey: 'market-state', profileId: 'market-state' },
      { zodiacKey: 'capital', profileId: 'capital' },
      { zodiacKey: 'fear-greed', profileId: 'fear-greed' },
      { zodiacKey: 'open-interest', profileId: 'positioning' },
      ...collectedDialogueMappings.zodiacProfile
    ]
  },
  defaultProfileId: 'session-open'
})

export const SESSION_PROFILES = configuredSessionProfiles()
export const sessionProfileOf = (id?: string): SessionProfile =>
  configuredSessionProfileOf(id) as unknown as SessionProfile
export const sessionProfileIdOf = configuredSessionProfileIdOf
export const sessionProfileIdForRun = configuredSessionProfileIdForRun
export const MARKET_STATE_WEEKLY_TRIGGER_PREFIX = analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix
export {
  sessionOpenProfile, calendarEventProfile, ustRatesProfile, marketStateProfile, marketStateWeeklyProfile,
  capitalProfile, fearGreedProfile, positioningProfile, CALENDAR_QUESTION_FAMILIES
}
export type { SessionProfile, SessionProfileId, SessionQuestionFamily, SessionQuestionSpec } from '@capabilities/shared-contracts'
