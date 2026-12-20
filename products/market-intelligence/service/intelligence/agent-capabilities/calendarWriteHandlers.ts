/** 产品旧路径转发壳（2026-12-20）：维护宏观日历 handler 已迁入 `capabilities/event-watch/tools/`。 */
import {
  handleOperateMacroCalendar as handleCapabilityOperateMacroCalendar,
  type MacroCalendarWriteDeps
} from '@capabilities/event-watch'
import type { ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { runAuditedWrite, type WriteHandlerDeps } from './writeAudit'
import {
  readCalendarProviderSnapshot,
  readCalendarReleaseTimeSnapshot,
  readCalendarRevisionSnapshot
} from './writeState'

export async function handleOperateMacroCalendar(
  input: unknown,
  deps: WriteHandlerDeps,
  context: ToolCallContext
): Promise<unknown> {
  const capabilityDeps: MacroCalendarWriteDeps = {
    macroCalendarOps: deps.macroCalendarOps,
    runAuditedWrite: (call) => runAuditedWrite({ ...call, deps }),
    readProviderSnapshot: (providerId) => readCalendarProviderSnapshot(deps, providerId),
    readReleaseTimeSnapshot: (eventKey) => readCalendarReleaseTimeSnapshot(deps, eventKey),
    readRevisionSnapshot: () => readCalendarRevisionSnapshot(deps)
  }
  return handleCapabilityOperateMacroCalendar(input, capabilityDeps, context)
}
