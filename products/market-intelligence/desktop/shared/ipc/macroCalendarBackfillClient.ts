import {
  MACRO_ECONOMIC_CALENDAR_IPC_METHODS, calendarBackfillItems,
  type CalendarBackfillDayInput, type CalendarBackfillDayStateResult, type CalendarBackfillIdentity,
  type CalendarBackfillItem, type CalendarBackfillItemState, type CalendarBackfillStateResult, type RequestCalendarBackfillInput, type RequestCalendarBackfillResult,
  type RequestTodayBackfillResult
} from '../../../contracts/macro/economicCalendarQueryContracts'

/**
 * **手动触发补采**（用户 2026-12-10）的渲染侧端口：三行查询入口 + 「补今天缺的」。
 *
 * 为什么单独一个文件：主客户端已到 500 行门禁边上（491），再加三个方法必然顶穿。
 * 这一块自己一个模块，主客户端只 spread 进来——`invoke` 由主客户端传进来，**不重复实现**
 * （`window.platform.products.invoke` 只有一处，出错时的兜底也只有一处）。
 */

export type CalendarBackfillClient = {
  /** 派一次取证：进自动那条队列，立刻回三态（行尾先显示「排队中」）。 */
  requestCalendarBackfill: (input: RequestCalendarBackfillInput) => Promise<RequestCalendarBackfillResult>
  /** 读三行各自的入口与现状：行尾三态只认它，界面不自己猜。 */
  readCalendarBackfillState: (input: Readonly<{ identity: CalendarBackfillIdentity }>) => Promise<CalendarBackfillStateResult>
  /** 「补今天缺的」：回实际入队条数（不是「今天缺几条」）。 */
  requestTodayBackfill: () => Promise<RequestTodayBackfillResult>
  /**
   * 一天里每一条事件的三个入口与现状：**「今天还有 N 条缺预期」那个 N 与点开后的列表都读它**，
   * 两边同一批（判据在主进程 `manualBackfillItemsOf`）。
   */
  readCalendarBackfillDayState: (input: CalendarBackfillDayInput) => Promise<CalendarBackfillDayStateResult>
}

type Invoke = (method: string, payload: unknown) => Promise<unknown>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 身份三段：非空且不含分隔符（拼键在服务侧，线上不出现分隔符）。 */
export function isCalendarBackfillIdentity(value: unknown): value is CalendarBackfillIdentity {
  if (!isRecord(value)) return false
  const { countryCode, metricKey, periodKey } = value
  return [countryCode, metricKey, periodKey].every((part) => typeof part === 'string' && part !== '' && !part.includes('|'))
}

const isItem = (value: unknown): value is CalendarBackfillItem =>
  typeof value === 'string' && (calendarBackfillItems as readonly string[]).includes(value)

/**
 * 一项的现状只在边界上收严：`state` 不在闭集里就当「还没查过」——**不画一个我们解释不了的状态词**。
 * `available` 缺省按 `false`：拿不到判据就不给入口（不给假入口）。
 */
function itemStateOf(value: unknown): CalendarBackfillItemState | undefined {
  if (!isRecord(value) || !isItem(value.item)) return undefined
  const state = value.state === 'queued' || value.state === 'done' || value.state === 'missed' ? value.state : 'idle'
  return Object.freeze({
    item: value.item,
    available: value.available === true,
    state,
    ...(typeof value.domain === 'string' && value.domain !== '' ? { domain: value.domain } : {}),
    ...(value.consensusKept === true ? { consensusKept: true } : {}),
    ...(value.item === 'consensus' && typeof value.consensusPresent === 'boolean'
      ? { consensusPresent: value.consensusPresent } : {})
  })
}

function stateResultOf(value: unknown): CalendarBackfillStateResult {
  if (!isRecord(value)) return { state: 'unavailable', reasonCode: 'read-failed' }
  if (value.state === 'unavailable') {
    return { state: 'unavailable', reasonCode: value.reasonCode === 'unknown-event' ? 'unknown-event' : 'read-failed' }
  }
  if (value.state !== 'available' || !Array.isArray(value.items)) {
    return { state: 'unavailable', reasonCode: 'read-failed' }
  }
  const items = value.items.map(itemStateOf).filter((entry): entry is CalendarBackfillItemState => entry !== undefined)
  return { state: 'available', items: Object.freeze(items) }
}

export function createCalendarBackfillClientMethods(invoke: Invoke): CalendarBackfillClient {
  return {
    async requestCalendarBackfill(input) {
      if (!isCalendarBackfillIdentity(input?.identity)) {
        return { state: 'unavailable', reasonCode: 'unknown-event', enqueued: 0 }
      }
      const items = Array.isArray(input.items) ? input.items.filter(isItem) : undefined
      const result = await invoke(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestCalendarBackfill,
        { identity: input.identity, ...(items === undefined || items.length === 0 ? {} : { items }) })
      const state = stateResultOf(result)
      const enqueued = isRecord(result) && typeof result.enqueued === 'number' ? result.enqueued : 0
      return { ...state, enqueued }
    },
    async readCalendarBackfillState(input) {
      if (!isCalendarBackfillIdentity(input?.identity)) return { state: 'unavailable', reasonCode: 'unknown-event' }
      return stateResultOf(await invoke(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readCalendarBackfillState,
        { identity: input.identity }))
    },
    async readCalendarBackfillDayState(input) {
      if (typeof input?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return { state: 'unavailable', reasonCode: 'read-failed' }
      }
      const result = await invoke(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readCalendarBackfillDayState,
        { date: input.date })
      if (!isRecord(result) || result.state !== 'available' || !Array.isArray(result.events)) {
        return { state: 'unavailable', reasonCode: 'read-failed' }
      }
      const events = result.events.filter(isRecord).flatMap((entry) => {
        // 先取出 items 再收窄身份：`isCalendarBackfillIdentity` 收窄之后就不认别的字段了。
        const rawItems: unknown = entry.items
        if (!Array.isArray(rawItems) || !isCalendarBackfillIdentity(entry)) return []
        const { countryCode, metricKey, periodKey } = entry
        const items = rawItems.map(itemStateOf).filter((item): item is CalendarBackfillItemState => item !== undefined)
        return [{ countryCode, metricKey, periodKey, items }]
      })
      return { state: 'available', events }
    },
    async requestTodayBackfill() {
      const result = await invoke(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestTodayBackfill, {})
      if (!isRecord(result)) return { state: 'unavailable', reasonCode: 'read-failed' }
      if (result.state === 'queued' && typeof result.enqueued === 'number') {
        return { state: 'queued', enqueued: result.enqueued }
      }
      return { state: 'unavailable', reasonCode: 'read-failed' }
    }
  }
}
