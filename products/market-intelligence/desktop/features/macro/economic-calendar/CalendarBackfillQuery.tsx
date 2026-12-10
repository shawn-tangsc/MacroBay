import type { ReactElement } from 'react'
import { Search } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import type { CalendarBackfillItem } from '../../../../contracts/macro/economicCalendarQueryContracts'
import type { EconomicCalendarText } from './economicCalendarText'
import type { CalendarBackfillItemView } from './useCalendarBackfill'

import './economicCalendar.css'

/**
 * **行尾那颗「让丑牛去查」**（用户 2026-12-10；形态按界面设计规格）。
 *
 * 三条硬约束落在这里：
 * ① **不可查就不给图标**——`available` 由主进程按写入口同一个判据给（`manualBackfillItemsOf`），
 *    界面不自己再判一遍，也就不存在「点了才被拒」；
 * ② **三态只在行尾文字上变，图标位置不动**：排队中换成转圈并禁用，已补/没查到把图标放回来，
 *    行宽靠右侧那截文字撑住，不会跳；
 * ③ 颜色只用两档：查询进行中与「已补」是 `--muted`，**「没查到」是 `--text-secondary`**——
 *    查不到是查证结果，不是我们出错，用 warn 会跟「读取失败」混成一件事。
 *
 * 已有的值照样可点（核对）：那种情况下排队中那句要说清「抓到后与现有值并列显示、不覆盖」。
 */
export function CalendarBackfillQuery({ ariaLabelKey, item, onSelect, resolveText, text, view }: {
  /** 读屏名（按行不同）：行里只有一个可访问名，不拿「查询」两个字糊过去。 */
  ariaLabelKey: string
  item: CalendarBackfillItem
  onSelect: (item: CalendarBackfillItem) => void
  resolveText: (key: string, params?: Record<string, string | number>) => string
  text: EconomicCalendarText
  view: CalendarBackfillItemView | undefined
}): ReactElement | null {
  if (view === undefined || !view.available) return null
  const queued = view.state === 'queued'
  const label = queued
    ? (view.consensusKept === true ? text.details.backfill.consensusKept : text.details.backfill.queued)
    : view.state === 'done'
      ? (view.domain === undefined ? text.details.backfill.doneWithoutDomain : text.details.backfill.done.replace('{domain}', view.domain))
      : view.state === 'missed' ? text.details.backfill.missed : undefined
  return <span className="mi-calendar-backfill" data-backfill={item} data-backfill-state={view.state}>
    <IconButton
      ariaLabelKey={ariaLabelKey}
      disabled={queued}
      icon={Search}
      loading={queued}
      onSelect={() => onSelect(item)}
      resolveText={resolveText}
      size="sm"
    />
    {label === undefined ? null
      : <span className="mi-calendar-backfill__state" data-state={view.state} role="status">{label}</span>}
  </span>
}
