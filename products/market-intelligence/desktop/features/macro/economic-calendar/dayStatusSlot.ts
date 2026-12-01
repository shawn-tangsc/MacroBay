import { marketCalendarPublicPolicy, type MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'

/**
 * 一天的**日状态槽**判定（界面结论 §2.5）：这一天是什么日子，与「今天有几条事件」无关。
 *
 * 三条判据，一处实现：
 * 1. **签名里没有事件数组**——结构上就不可能因为「今天 0 条」而不画。0 条也画、40 条也画；
 *    内容节（事件行）按自己的 `length>0` 决定渲染，两者谁也不替谁撑开。
 * 2. `available` 且有这一天的标记 → `marker`；`available` 而没有 → `none`（那天确实没有休市/假日）。
 * 3. **只有 `available` 才按天说话**。`unavailable`（这一年没拉到）与 `disabled`（读者自己关掉了源）
 *    都是**整月**这一件事、各由一句**视图级**的话交代（月格标题行 / 卡片那一级），按天再画就是
 *    一个月三十条重复噪音；`unavailable` 更糟——它会被读成「这一天读不到」，和「整月读不到」
 *    变成两件事。这两种情况这里一律 `none`（Chief 2026-11-26 拍的口径）。
 *
 * 三态**缺席**（旧写入路径 / 旧快照没带这个字段）→ `none`：不猜。缺字段不是「没有休市」。
 */
export type CalendarDayNotesState = typeof marketCalendarPublicPolicy.dayNotesStates[number]

export type CalendarDayStatusSlot =
  | Readonly<{ kind: 'marker'; note: MarketCalendarDayNote }>
  | Readonly<{ kind: 'none' }>

export const noDayStatusSlot: CalendarDayStatusSlot = Object.freeze({ kind: 'none' })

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
  // 非 `available` 一律不按天说（视图级那句接管，见文件头第 3 条）。
  if (state !== 'available') return noDayStatusSlot
  const note = read.dayNotes?.find((entry) => entry.day === day)
  return note === undefined ? noDayStatusSlot : Object.freeze({ kind: 'marker' as const, note })
}

/**
 * 视图级那一句归谁：`disabled`（读者自己关的）/ `unavailable`（整年没拉到）/ 没有。
 *
 * **同一处判据**：按天说话了没有由 `calendarDayStatusSlot` 判，整月那句话由这里判，两者都在本文件。
 * 哪个界面把这句话画出来（月格标题行、卡片那一级）由各自的组件决定，但它们不许再自己比一次字符串——
 * 两个组件各写一遍 `state === 'unavailable'`，改口径时就会漏掉一处。
 */
export function calendarDayNotesViewLevel(
  read: Readonly<{ dayNotesState?: CalendarDayNotesState }>
): 'disabled' | 'unavailable' | undefined {
  return read.dayNotesState === 'disabled' || read.dayNotesState === 'unavailable'
    ? read.dayNotesState
    : undefined
}
