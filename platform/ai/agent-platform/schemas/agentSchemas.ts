import type { AgentType, UniqueModelId } from '../../agent/contracts/agentType'

export { agentTypes, type AgentType, type UniqueModelId } from '../../agent/contracts/agentType'
import {
  DEFAULT_PERMISSION_MODE,
  agentPermissionModes,
  isAgentPermissionMode,
  normalizePermissionMode,
  type AgentPermissionMode
} from '../../agent/contracts/agentPermissionMode'

export {
  DEFAULT_PERMISSION_MODE,
  agentPermissionModes,
  isAgentPermissionMode,
  normalizePermissionMode,
  type AgentPermissionMode
} from '../../agent/contracts/agentPermissionMode'

import {
  agentEffortLevels,
  agentSchedulerTypes,
  type AgentBase,
  type AgentConfiguration,
  type AgentEffort,
  type AgentEntity,
  type AgentSchedulerType
} from '../../agent/contracts/agentEntity'

export {
  agentEffortLevels,
  agentSchedulerTypes,
  type AgentBase,
  type AgentConfiguration,
  type AgentEffort,
  type AgentEntity,
  type AgentSchedulerType
} from '../../agent/contracts/agentEntity'

export const DEFAULT_MAX_TURNS = 100
export const DEFAULT_HEARTBEAT_ENABLED = true
export const DEFAULT_HEARTBEAT_INTERVAL = 30

export type CreateAgentDto = AgentBase & {
  type: AgentType
}

export type UpdateAgentDto = Partial<AgentBase>

export type SanitizedAgentConfiguration = {
  data: AgentConfiguration | undefined
  invalidKeys: string[]
}

const stringArrayKeys = new Set<keyof AgentConfiguration>(['slash_commands'])
const stringRecordKeys = new Set<keyof AgentConfiguration>(['env_vars'])
const stringKeys = new Set<keyof AgentConfiguration>([
  'avatar',
  'permission_mode',
  'effort',
  'scheduler_type',
  'scheduler_cron',
  'scheduler_last_run'
])
const numberKeys = new Set<keyof AgentConfiguration>([
  'max_turns',
  'scheduler_interval',
  'scheduler_one_time_delay',
  'heartbeat_interval'
])
const booleanKeys = new Set<keyof AgentConfiguration>([
  'soul_enabled',
  'bootstrap_completed',
  'scheduler_enabled',
  'heartbeat_enabled',
  'requireSessionToolAllowlist'
])

export function isAgentEffort(value: unknown): value is AgentEffort {
  return typeof value === 'string' && (agentEffortLevels as readonly string[]).includes(value)
}

export function normalizeAgentEffort(value: unknown): AgentEffort | null {
  return isAgentEffort(value) ? value : null
}

export function isSoulModeEnabled(configuration: AgentConfiguration | undefined | null): boolean {
  return configuration?.soul_enabled === true
}

export function sanitizeAgentConfiguration(raw: unknown): SanitizedAgentConfiguration {
  if (raw == null) return { data: undefined, invalidKeys: [] }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { data: undefined, invalidKeys: ['<root>'] }

  const invalidKeys: string[] = []
  const data: AgentConfiguration = {}

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isKnownConfigurationKey(key)) {
      data[key] = value
      continue
    }

    if (key === 'effort' && !isAgentEffort(value)) {
      invalidKeys.push(key)
      continue
    }
    if (stringKeys.has(key) && !isValidStringConfigurationValue(key, value)) {
      invalidKeys.push(key)
      continue
    }
    if (numberKeys.has(key) && !isFiniteNumber(value)) {
      invalidKeys.push(key)
      continue
    }
    if (booleanKeys.has(key) && typeof value !== 'boolean') {
      invalidKeys.push(key)
      continue
    }
    if (stringArrayKeys.has(key) && !isStringArray(value)) {
      invalidKeys.push(key)
      continue
    }
    if (stringRecordKeys.has(key) && !isStringRecord(value)) {
      invalidKeys.push(key)
      continue
    }

    data[key] = value
  }

  return { data, invalidKeys }
}

function isKnownConfigurationKey(key: string): key is keyof AgentConfiguration {
  return (
    stringKeys.has(key as keyof AgentConfiguration) ||
    numberKeys.has(key as keyof AgentConfiguration) ||
    booleanKeys.has(key as keyof AgentConfiguration) ||
    stringArrayKeys.has(key as keyof AgentConfiguration) ||
    stringRecordKeys.has(key as keyof AgentConfiguration)
  )
}

function isValidStringConfigurationValue(key: keyof AgentConfiguration, value: unknown): boolean {
  if (typeof value !== 'string') return false
  if (key === 'permission_mode') return isAgentPermissionMode(value)
  if (key === 'scheduler_type') return (agentSchedulerTypes as readonly string[]).includes(value)
  return true
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.values(value).every((item) => typeof item === 'string')
}
