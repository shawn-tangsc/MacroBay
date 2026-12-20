/** 产品旧路径转发壳（2026-12-20）：日历域实现已迁入 `capabilities/event-watch/macro-calendar/`。 */
import {
  createMacroCalendarScheduleJobRuntime as createCapabilityScheduleJobRuntime,
  macroCalendarScheduleJobPolicy
} from '@capabilities/event-watch'
import { createWorkLogWritePoints } from '../store/workLogWritePoints'
import { createWorkLogStore } from '../store/workLogStore'
import { beginCalendarCollectionStreamLine } from './macroCalendarCollectionStreamLine'

export { macroCalendarScheduleJobPolicy } from '@capabilities/event-watch'
export type { MacroCalendarScheduleJobRuntime } from '@capabilities/event-watch'
export type { MacroCalendarScheduleJobRuntimePorts } from '@capabilities/event-watch'

export function createMacroCalendarScheduleJobRuntime(
  deps: Parameters<typeof createCapabilityScheduleJobRuntime>[0]
): ReturnType<typeof createCapabilityScheduleJobRuntime> {
  return createCapabilityScheduleJobRuntime(deps, {
    createWebMetadataWorkLog: (database) => createWorkLogWritePoints({
      database, workLog: createWorkLogStore(database)
    }),
    beginCollectionStream: (sourceId) => beginCalendarCollectionStreamLine(sourceId)
  })
}
