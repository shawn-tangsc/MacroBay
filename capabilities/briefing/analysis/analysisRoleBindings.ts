/**
 * 分析运行的角色与会话档位绑定（从生成表与能力钩子构建，不 import 产品）。
 *
 * 角色行来自生成的 `capabilityAgentRoles`，模块归属来自生成的 `capabilityAnalysisRoleProjection`；
 * 会话档位来自各能力 `analysis.hooks` 的 `dialogue` 贡献。产品模块只需注入自己的选档映射，
 * 不再另抄一份角色表或档位表。
 */
import type { CapabilityAgentRoleRow, SessionProfile, SessionProfileId } from '@capabilities/shared-contracts'
import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'
import { capabilityAnalysisRoleProjection } from '@capabilities/generated/capabilityAnalysisRoleProjection'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import { createAnalysisRoleResolver } from '@platform/ai/analysis-run/run/role'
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

export type AgentRole = CapabilityAgentRoleRow

const orderRoles = (roles: readonly AgentRole[]): readonly AgentRole[] => Object.freeze(
  [...roles].sort((left, right) => Number(left.order) - Number(right.order) || left.agentId.localeCompare(right.agentId))
)

/** 十二主代理人（lead），按旧角色表顺序。 */
export const agentRoles: readonly AgentRole[] = orderRoles(
  capabilityAgentRoles.filter((role) => role.ownerAgentId === undefined)
)

const analysisRoleResolver = createAnalysisRoleResolver({
  roles: agentRoles,
  projection: capabilityAnalysisRoleProjection,
  moduleBeforeSignal: ['macro-calendar']
})

export const analysisModuleZodiac = analysisRoleResolver.moduleZodiac
export const analysisRoleForTrigger = analysisRoleResolver.roleForTrigger

const sessionProfileObjects = sessionProfilesFromContributions(capabilityAnalysisHookContributions)
const collectedDialogueMappings = sessionProfileMappingsFromContributions(capabilityAnalysisHookContributions)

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

export const sessionProfileOf = (id?: string): SessionProfile =>
  configuredSessionProfileOf(id) as unknown as SessionProfile
export const sessionProfileIdOf = configuredSessionProfileIdOf
export const sessionProfileIdForRun = configuredSessionProfileIdForRun
export const MARKET_STATE_WEEKLY_TRIGGER_PREFIX = analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix
export const SESSION_PROFILES = configuredSessionProfiles()
export type { SessionProfile, SessionProfileId }
