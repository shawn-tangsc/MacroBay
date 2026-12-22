import { recordWork, type WorkRecordInput } from '@platform/agent-hall'
import { WORK_LOG_FIXED_ROLE_KEYS } from '@platform/i18n/workLogFixedRoleCopy'

import { PLATFORM_ROLES } from '@platform/ai/agent/roles/platformRoles'

/**
 * 产品侧发生、由主理人固定角色（`chief`）实际执行的动作（§9.10 必补③）：如请主理人建群。
 * B3：动作记录机制归平台 agent-hall；`chief` 键取自平台固定角色表。
 * 与平台侧 `chiefWorkLog` 同一口径：一条动作一条链，走公共入口 `recordWork`，只存键与参数。
 */
export type ChiefProductActionKind = 'openGroup'

const TITLE_KEYS: Readonly<Record<ChiefProductActionKind, string>> = Object.freeze({
  openGroup: WORK_LOG_FIXED_ROLE_KEYS.chiefOpenGroup
})

export type ChiefProductActionLog = Readonly<{
  finish: (payload?: Readonly<Record<string, unknown>>) => void
  fail: (reason: string, payload?: Readonly<Record<string, unknown>>) => void
}>

const NOOP: ChiefProductActionLog = Object.freeze({ finish: () => undefined, fail: () => undefined })

function writeQuietly(
  input: WorkRecordInput,
  log?: (event: string, fields: Record<string, unknown>) => void
): boolean {
  try {
    recordWork(input)
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!message.includes('work record runtime is not configured')) {
      log?.('chief.work-log.write-failed', { workKey: input.workKey, event: input.event, message })
    }
    return false
  }
}

export function beginChiefProductWorkLog(input: Readonly<{
  kind: ChiefProductActionKind
  workKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  payload?: Readonly<Record<string, unknown>>
  log?: (event: string, fields: Record<string, unknown>) => void
}>): ChiefProductActionLog {
  const titleKey = TITLE_KEYS[input.kind]
  const startedAt = new Date().toISOString()
  const base = {
    workKey: input.workKey,
    actorId: PLATFORM_ROLES.chief.id,
    titleKey,
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams })
  } as const
  const started = writeQuietly({
    ...base,
    event: 'start',
    occurredAt: startedAt,
    ...(input.payload === undefined ? {} : { payload: input.payload })
  }, input.log)
  if (!started) return NOOP
  let settled = false
  const settle = (event: 'finish' | 'fail', payload?: Readonly<Record<string, unknown>>, reason?: string): void => {
    if (settled) return
    settled = true
    const endedAt = new Date().toISOString()
    const seconds = Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 10) / 100)
    writeQuietly({
      ...base,
      event,
      occurredAt: endedAt,
      payload: {
        ...(payload ?? {}),
        seconds,
        ...(reason === undefined ? {} : { reason })
      }
    }, input.log)
  }
  return Object.freeze({
    finish: (payload) => settle('finish', payload),
    fail: (reason, payload) => settle('fail', payload, reason)
  })
}
