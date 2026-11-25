import { marketCalendarPublicPolicy, type MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'

/**
 * 一天的**日状态槽**判定（界面结论 §2.5）：这一天是什么日子，与「今天有几条事件」无关。
 *
 * 四条判据，一处实现：
 * 1. **签名里没有事件数组**——结构上就不可能因为「今天 0 条」而不画。0 条也画、40 条也画；
 *    内容节（事件行）按自己的 `length>0` 决定渲染，两者谁也不替谁撑开。
 * 2. `available` 且有这一天的标记 → `marker`；`available` 而没有 → `none`（那天确实没有休市/假日）。
 * 3. `unavailable`（源开着但这一年没拉到）→ `unreadable`：**按天**说「休市信息暂时读不到」，
 *    不许画成「今天开市」（PRD 判据 3）。
 * 4. `disabled`（读者自己在设置里关掉了那个源）→ `none`：它是一句**视图级**的话，只出现一次；
 *    画在每天上就是一个月三十条重复噪音。
 *
 * 三态**缺席**（旧写入路径 / 旧快照没带这个字段）→ `none`：不猜。缺字段不是「没有休市」。
 */
export type CalendarDayNotesState = typeof marketCalendarPublicPolicy.dayNotesStates[number]

export type CalendarDayStatusSlot =
  | Readonly<{ kind: 'marker'; note: MarketCalendarDayNote }>
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{ kind: 'none' }>

export const noDayStatusSlot: CalendarDayStatusSlot = Object.freeze({ kind: 'none' })
const unreadableSlot: CalendarDayStatusSlot = Object.freeze({ kind: 'unreadable' })

export function calendarDayStatusSlot(
  read: Readonly<{
    dayNotes?: readonly MarketCalendarDayNote[]
    dayNotesState?: CalendarDayNotesState
  }>,
  day: string
): CalendarDayStatusSlot {
  const state = read.dayNotesState
  // 三态缺席：这条读没告诉我们能不能判，一个字都不多说（不画成开市、也不画成读不到）。
  if (state === undefined) return noDayStatusSlot
  if (state === 'disabled') return noDayStatusSlot
  if (state === 'unavailable') return unreadableSlot
  const note = read.dayNotes?.find((entry) => entry.day === day)
  return note === undefined ? noDayStatusSlot : Object.freeze({ kind: 'marker' as const, note })
}
