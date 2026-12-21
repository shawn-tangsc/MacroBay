import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { guardProductToolOutput } from '@platform/ai/product-tools/sensitiveDataGuard'
import { validateCapabilityInput } from '@platform/ai/product-tools/strictInputGuard'

import {
  handleGetCalendarState,
  handleQueryMacroCalendar,
  type ReadCalendarHandlerDeps
} from './readCalendarHandlers'
import {
  handleOperateMacroCalendar,
  type MacroCalendarWriteDeps
} from './calendarWriteHandlers'
import { calendarStateInputSchema, macroCalendarMonthInputSchema } from './calendarToolSchemas'
import {
  calendarWriteActionRules,
  operateMacroCalendarInputSchema
} from './calendarWriteToolSchemas'

/**
 * 日历三个 agent 工具的**平台签名**入口（§4.1.20：manifest `entrypoints[].handler` 指向这里）。
 *
 * 产品旧的 `wrapProductToolHandler`（输入校验 → handler → 输出脱敏）与依赖注入一起迁到这里：
 * 装配处调用 `setCalendarToolDeps` 绑一次（日历动作端口、审计与查询服务由产品在启动时给），
 * 未绑定时 fail-closed 回具名错误，不静默空答。旧 handler（带 deps 参数）仍保留给产品过渡壳。
 */
export type CalendarToolDeps = Readonly<{
  read?: ReadCalendarHandlerDeps
  write?: MacroCalendarWriteDeps
}>

let boundDeps: CalendarToolDeps | undefined

export function setCalendarToolDeps(deps: CalendarToolDeps | undefined): void {
  boundDeps = deps
}

async function guarded(
  input: unknown,
  schema: Record<string, unknown>,
  actionRules: Parameters<typeof validateCapabilityInput>[2],
  run: () => Promise<unknown>
): Promise<unknown> {
  const validation = validateCapabilityInput(input, schema, actionRules)
  if (!validation.ok) throw new ProductToolGuardError(validation.code, validation.message)
  let output: unknown
  try {
    output = await run()
  } catch (error) {
    if (error instanceof ProductToolGuardError) throw error
    throw new ProductToolGuardError('handler-error', 'Tool execution failed.')
  }
  return guardProductToolOutput(output)
}

function readDeps(): ReadCalendarHandlerDeps {
  const deps = boundDeps?.read
  if (deps === undefined) throw new ProductToolGuardError('handler-error', 'calendar-read-tool-unconfigured')
  return deps
}

export async function handleQueryMacroCalendarTool(
  input: unknown,
  _context?: ToolCallContext
): Promise<unknown> {
  const deps = readDeps()
  return guarded(input, macroCalendarMonthInputSchema, undefined, () => handleQueryMacroCalendar(input, deps))
}

export async function handleGetCalendarStateTool(
  input: unknown,
  _context?: ToolCallContext
): Promise<unknown> {
  const deps = readDeps()
  return guarded(input, calendarStateInputSchema, undefined, () => handleGetCalendarState(input, deps))
}

export async function handleOperateMacroCalendarTool(
  input: unknown,
  context: ToolCallContext
): Promise<unknown> {
  const deps = boundDeps?.write
  if (deps === undefined) throw new ProductToolGuardError('handler-error', 'calendar-write-tool-unconfigured')
  return guarded(
    input,
    operateMacroCalendarInputSchema,
    calendarWriteActionRules.operate_macro_calendar,
    () => handleOperateMacroCalendar(input, deps, context)
  )
}
