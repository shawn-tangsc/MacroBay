import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'
import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'
import {
  calendarStateInputSchema,
  calendarStateOutputSchema,
  macroCalendarMonthInputSchema,
  macroCalendarMonthOutputSchema
} from './calendarToolSchemas'
import {
  operateMacroCalendarInputSchema,
  operateMacroCalendarOutputSchema
} from './calendarWriteToolSchemas'

/**
 * event-watch 的 3 个 agent 工具声明（`query_macro_calendar` / `get_calendar_state` /
 * `operate_macro_calendar`）：从产品 `agent-capabilities/capabilityCatalog.ts` 归位到能力包，
 * 与同域 schema（`calendarToolSchemas` / `calendarWriteToolSchemas`）和 handler 同住一处。
 * handlerId 仍拼产品前缀（`CALENDAR_PRODUCT_ID`），产品聚合薄壳按 id 对回本能力 handler。
 */
const READ_OUTPUT_BYTES = 64 * 1024

type EventWatchCalendarTool = IntelligenceAgentCapability & CapabilityToolDeclaration

export const eventWatchCalendarCapabilities: readonly EventWatchCalendarTool[] = Object.freeze([
  {
    id: 'query_macro_calendar',
    domain: 'calendar',
    kind: 'read',
    title: { 'zh-CN': '宏观日历月查询', 'en-US': 'Macro calendar month' },
    description:
      '按 YYYY-MM 查询某个月的宏观日历，同时返回「官方日历」（[secret]/Fed/BEA 等官方发布）与「市场日历」（0xRouter 的市场事件），并在 events 里给出带 source 标记的合并时间线。官方侧回答官方发布与发布值，市场侧回答市场预期（consensus）、前值与已公布值，两者口径不同，不要混用。每个事件带 surprise（beat/miss/inline/consensus-unavailable）；可比时另有 surpriseValue 与 surpriseUnit（pp=百分点，relative-percent=相对预期偏离百分比），不可比或缺少一侧时给 surpriseReason，不要自己再做减法或换算单位。官方源不提供 consensus，所以官方事件恒为 consensus-unavailable。限制：asOf 之后才发生的事件修订不会出现；某一侧不可用时该侧为 unavailable 并写进 caveats，另一侧照常返回；市场日历是分页读取的，工具会翻完所有页，但 events 默认只保留前 120 条，截断时 truncated=true 且 totalEvents 给出总数，问某一天时请用 from/to 收窄（ISO 时间，含时区）；events 为空表示两侧都没有该月条目，不是「当天没有数据发布」；maxEvents 最大 300。',
    inputSchema: macroCalendarMonthInputSchema,
    outputSchema: macroCalendarMonthOutputSchema,
    schemaVersion: 1,
    readOnly: true,
    requiresTemporalBoundary: true,
    requiresApproval: 'never',
    handlerId: `${CALENDAR_PRODUCT_ID}.query-macro-calendar`,
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'get_calendar_state',
    domain: 'calendar',
    kind: 'read',
    title: { 'zh-CN': '日历供应商状态', 'en-US': 'Calendar provider state' },
    description:
      '读取宏观日历供应商的开关与读者自己改过的发布时间覆盖。providers 里 configured=false 且 enabled=null 表示该供应商从未保存过设置，不是「已停用」；releaseTimes 逐条给出被读者覆盖的 eventKey、发布时间与发布日，没有覆盖时为空数组，不编造约定默认时间。限制：只回答供应商设置与发布时间覆盖，事件、发布值与预期差由 query_macro_calendar 回答；不返回任何凭据、URL、原始 HTTP 响应或调度内部结构。',
    inputSchema: calendarStateInputSchema,
    outputSchema: calendarStateOutputSchema,
    schemaVersion: 1,
    readOnly: true,
    requiresTemporalBoundary: false,
    requiresApproval: 'never',
    handlerId: `${CALENDAR_PRODUCT_ID}.get-calendar-state`,
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  },
  {
    id: 'operate_macro_calendar',
    domain: 'calendar',
    kind: 'write',
    title: { 'zh-CN': '维护宏观日历', 'en-US': 'Operate macro calendar' },
    description:
      '维护宏观日历供应商与发布时间，每次调用都会先请用户确认。动作：save-provider-profile（启用/停用供应商）、run-provider-now、test-provider-connection、set-release-time 与 clear-release-time（读者自己的发布时间覆盖，写入后立即回读）、refresh-bls-employment 与 refresh-fed-fomc（会改写已发布数值，必须同时传 acknowledgeOverwrite=true；真正的二次确认由产品注入，模型不能传 confirmed）、sync-bls-schedule（按年份同步 [secret] 日程）、preview-manual-ics 与 import-manual-ics（先预览再导入手工 ICS）。限制：不返回原始 HTTP 响应、证据正文或凭据；预览不落库，导入才是显式写入。',
    inputSchema: operateMacroCalendarInputSchema,
    outputSchema: operateMacroCalendarOutputSchema,
    schemaVersion: 1,
    readOnly: false,
    requiresTemporalBoundary: false,
    requiresApproval: 'always',
    handlerId: `${CALENDAR_PRODUCT_ID}.operate-macro-calendar`,
    timeoutMs: 15_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  }
])

export const queryMacroCalendarTool = eventWatchCalendarCapabilities[0]!
export const getCalendarStateTool = eventWatchCalendarCapabilities[1]!
export const operateMacroCalendarTool = eventWatchCalendarCapabilities[2]!
