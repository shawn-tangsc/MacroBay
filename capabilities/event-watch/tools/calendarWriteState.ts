import { computeCalendarRevision } from '@platform/ai/product-tools/configurationRevision'

import type { MacroCalendarSettingsProviderId } from '../contracts/economicCalendarQueryContracts'
import type { MacroCalendarConfigurationState, MacroCalendarWriteOps, WriteSnapshot } from './calendarWriteHandlers'

/**
 * 日历写审计的三类快照（2026-12-21 从产品 `agent-capabilities/writeState.ts` 迁入本能力）。
 *
 * 只读注入的动作端口，不碰产品装配：revision 由平台 `computeCalendarRevision` 按同一份
 * provider 开关与发布时间算出，与写审计的 before/after 用同一把尺。
 */
export type CalendarWriteConfigurationState = Readonly<{
  revision: string
  providers: MacroCalendarConfigurationState['providers']
  releaseTimes: MacroCalendarConfigurationState['releaseTimes']
}>

export async function readCalendarConfiguration(
  ops: Pick<MacroCalendarWriteOps, 'readConfiguration'>
): Promise<CalendarWriteConfigurationState> {
  const configuration = await ops.readConfiguration()
  return {
    revision: computeCalendarRevision(configuration),
    providers: configuration.providers,
    releaseTimes: configuration.releaseTimes
  }
}

export async function readCalendarProviderSnapshot(
  ops: Pick<MacroCalendarWriteOps, 'readConfiguration' | 'readProviderState'>,
  providerId: MacroCalendarSettingsProviderId
): Promise<WriteSnapshot> {
  const [state, enabled] = await Promise.all([
    readCalendarConfiguration(ops),
    ops.readProviderState(providerId)
  ])
  return { revision: state.revision, value: { enabled } }
}

export async function readCalendarReleaseTimeSnapshot(
  ops: Pick<MacroCalendarWriteOps, 'readConfiguration' | 'readReleaseTime'>,
  eventKey: string
): Promise<WriteSnapshot> {
  const [state, releaseTime] = await Promise.all([
    readCalendarConfiguration(ops),
    ops.readReleaseTime(eventKey)
  ])
  return {
    revision: state.revision,
    value: {
      releaseTime: releaseTime?.scheduledAt ?? null,
      releaseDate: releaseTime?.scheduledDate ?? null
    }
  }
}

export async function readCalendarRevisionSnapshot(
  ops: Pick<MacroCalendarWriteOps, 'readConfiguration'>
): Promise<WriteSnapshot> {
  const state = await readCalendarConfiguration(ops)
  return { revision: state.revision, value: {} }
}
