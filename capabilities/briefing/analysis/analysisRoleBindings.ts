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
  configureAnalysisAuthors,
  registerAnalysisAuthorForRole
} from '@platform/ai/analysis-run/run/authors'
import { resolveAnalysisAuthorRuntime } from '@platform/ai/agent/capabilities/runtime'
import {
  analysisAllowedToolsFor,
  buildAnalysisTaskMessages
} from '@capabilities/intelligence'
import { EVENT_TRADE_TRIGGER_KEYS } from '@capabilities/macro-research'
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

export const analysisAuthorZodiacKeys = analysisRoleResolver.authorZodiacKeys
export const analysisModuleZodiac = analysisRoleResolver.moduleZodiac
export const analysisRoleForZodiacKey = analysisRoleResolver.roleForZodiacKey
export const analysisRoleForTrigger = analysisRoleResolver.roleForTrigger

/**
 * 分析作者（DSH 生肖 bot）登记（2026-12-22 线上故障恢复）：
 * 191065d4d 删掉产品 service 层时，`intelligenceModule` 里这段 `configureAnalysisAuthors` +
 * 按角色 `registerAnalysisAuthorForRole` 一起被带走，`analysisAuthorFor` 恒为 undefined，
 * 引擎于是退回直连模型供应商（4xx）——所有分析都记成失败。作者表与角色/工具/任务消息都归
 * 能力与平台装配层：这里在角色绑定加载时登记一次，运行时解析 `resolveAnalysisAuthorRuntime`
 * 仍是调用时惰性执行，启动不拉起 DSH。
 */
function configureAuthorRegistrations(): void {
  configureAnalysisAuthors({
    roleForZodiacKey: analysisRoleForZodiacKey,
    roleForTrigger: analysisRoleForTrigger,
    allowedToolsFor: analysisAllowedToolsFor,
    buildTaskMessages: buildAnalysisTaskMessages
  })
  for (const zodiacKey of analysisAuthorZodiacKeys) {
    registerAnalysisAuthorForRole({
      zodiacKey,
      timeoutMs: 600_000,
      resolveRuntime: async (role) => {
        const runtime = await resolveAnalysisAuthorRuntime(role.agentId)
        return runtime === undefined ? undefined : { port: runtime.port, botId: runtime.botId }
      }
    })
  }
}

configureAuthorRegistrations()

const sessionProfileObjects = sessionProfilesFromContributions(capabilityAnalysisHookContributions)
const collectedDialogueMappings = sessionProfileMappingsFromContributions(capabilityAnalysisHookContributions)

configureSessionProfiles({
  profiles: Object.values(sessionProfileObjects),
  mappings: {
    triggerKeyProfilePrefixes: [
      { prefix: 'signal.ust-rates.', profileId: 'ust-rates' },
      { prefix: analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix, profileId: 'market-state-weekly' },
      // 宏观抽屉「叫辰龙解读」：同一组 manual 键带 moduleId:'ust-rates' 才落新宏观解读档；
      // 不带 moduleId 的仍按 zodiacKey 走其它档（日历发布解读 calendar-event 不受影响）。
      { prefix: 'manual.refresh', moduleId: 'ust-rates', profileId: 'ust-rates' },
      { prefix: 'manual.initial', moduleId: 'ust-rates', profileId: 'ust-rates' },
      // 辰龙事件交易三档是单轮结构化档（eventTradePlan / eventTradeCall / eventTradeReview），
      // 不走多轮对话：否则按生肖键 macro-calendar 落到「日历发布解读」对话档，输出里没有 eventTradePlan。
      { prefix: EVENT_TRADE_TRIGGER_KEYS.plan, profileId: null },
      { prefix: EVENT_TRADE_TRIGGER_KEYS.conclusion, profileId: null },
      { prefix: EVENT_TRADE_TRIGGER_KEYS.expiryReview, profileId: null },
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
