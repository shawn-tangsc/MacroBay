import type { ReactElement } from 'react'

import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import type { EconomicCalendarText } from './economicCalendarText'

/**
 * **「今天还有 N 条缺预期」那行**（2026-12-10 Chief 定的第 ④ 个触发点）。
 *
 * 三条形态硬约束：
 * ① **`N = 0` 时整行不渲染**——不是渲染成不可点。空行本身是废话（Chief 口径）。
 * ② **整行可点**，行里不再放独立按钮（行内塞 IconButton 即红）：行尾那个「查」是**文字**，
 *    只是让读者看出这里能点，不是第二个控件。
 * ③ 可访问名走 i18n 键（带 N），不许字面量。
 *
 * 计数与列表同一批：`count` 由 `useCalendarBackfillDay` 从主进程那一个判据算出来，
 * 这个组件**不自己数事件**（那正是「写 3 条、点开 2 条」的来源）。
 */
export function CalendarBackfillGapRow({ count, onOpen, text }: {
  /** 这一天里「预期还缺、且现在可查」的事件数；`0` → 整行不渲染。 */
  count: number
  onOpen: () => void
  text: EconomicCalendarText
}): ReactElement | null {
  const resolveText = useProductTextKey()
  if (count <= 0) return null
  const sentence = text.details.backfill.gapRow.replace('{count}', String(count))
  const aria = text.details.backfill.gapRowAria.replace('{count}', String(count))
  return <button type="button" className="mi-calendar-backfill-gap" data-backfill-gap={count}
    aria-label={aria} onClick={onOpen} title={sentence}>
    <span className="mi-calendar-backfill-gap__text">{sentence}</span>
    <span className="text-action mi-calendar-backfill-gap__action" aria-hidden="true">
      {text.details.backfill.gapRowAction}
    </span>
  </button>
}
