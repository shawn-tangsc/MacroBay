import type { ReactNode } from 'react'

import type { EconomicCalendarText } from './economicCalendarText'
import type { CalendarDayItem } from '../calendar/economicCalendarDayModel'
import { CalendarBackfillGapRow } from './CalendarBackfillGapRow'
import { CalendarBackfillQuery } from './CalendarBackfillQuery'
import { calendarBackfillEventKeyOf, missingConsensus, useCalendarBackfillDay }
  from './useCalendarBackfillDay'
import type { CalendarBackfillClientPort } from './calendarClientPorts'
import { useOptionalCalendarClients } from './CalendarClientsContext'

/**
 * **「今天还有 N 条缺预期」那一块**（2026-12-10：Chief 定的第 ④ 个触发点）。
 *
 * 一行 + 一堆行尾按钮，**必须同源**：两样都从这一个 hook 的同一份 day-state 里取，
 * 「缺预期」的判据是 `missingConsensus` 一处（`available && !consensusPresent`）。
 * 拆成两个组件各自读一次库，数字与列表就会各说各的——而这行的全部意义就是那个数字。
 *
 * 为什么单独一个文件：抽屉（`MacroIndicatorDrawer`）贴着 500 行门禁，这一块的取数、判据与
 * 渲染都放这里，抽屉只留两行接线。
 */
export type CalendarDayBackfillEntry = Readonly<{
  /** 计数行本身（`N = 0` 时它自己返回 `null`，调用方不用再判）。 */
  row: ReactNode
  /** 列表行尾那颗查询：只给「缺预期且现在可查」的行，其余返回 `undefined`（行保持原样）。 */
  trailingOf: (item: CalendarDayItem) => ReactNode
}>

export function useCalendarDayBackfillEntry(input: Readonly<{
  date: string
  onOpen: () => void
  text: EconomicCalendarText
  /** 可访问名解析器（行尾按钮用）：传 `(key) => key` 会把键原样念给读屏，所以必传。 */
  resolveText: (key: string, params?: Record<string, string | number>) => string
  /** 取数口（用例注入假客户端；生产用模块级那个）。 */
  client?: CalendarBackfillClientPort
}>): CalendarDayBackfillEntry {
  const injected = useOptionalCalendarClients()
  const client = input.client ?? injected?.macro
  if (client === undefined) throw new Error('calendar-client-provider-missing')
  const { gap } = useCalendarBackfillDay(input.date, client)

  const trailingOf = (item: CalendarDayItem): ReactNode => {
    // 期权到期档位行不是事件（没有 `event`），也就没有「预期」这一格。
    if (item.source === 'option-expiry') return undefined
    const identity = item.source === 'official'
      ? { countryCode: item.event.countryCode, metricKey: item.event.titleKey, periodKey: item.event.periodKey }
      : item.event.countryCode === null || item.event.eventNameKey === undefined || item.event.periodKey === undefined
        ? undefined
        : { countryCode: item.event.countryCode, metricKey: item.event.eventNameKey, periodKey: item.event.periodKey }
    if (identity === undefined) return undefined
    const view = gap.consensusOf(calendarBackfillEventKeyOf(identity))
    // 与那个 N 同一个判据：不是「缺预期」的行不挂这颗按钮。
    if (view === undefined || !missingConsensus(view)) return undefined
    return <CalendarBackfillQuery
      ariaLabelKey="pages.intelligence.portal.calendar.details.backfill.queryConsensus"
      item="consensus"
      onSelect={() => { void client.requestCalendarBackfill({ identity, items: ['consensus'] }) }}
      resolveText={input.resolveText}
      text={input.text}
      view={view}
    />
  }

  return {
    row: <CalendarBackfillGapRow count={gap.count} onOpen={input.onOpen} text={input.text} />,
    trailingOf
  }
}
