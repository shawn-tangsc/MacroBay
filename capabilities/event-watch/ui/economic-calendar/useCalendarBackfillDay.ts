import { useEffect, useState } from 'react'

import type {
  CalendarBackfillDayInput, CalendarBackfillItemState
} from '@capabilities/event-watch/browser'
import type { CalendarBackfillClientPort } from './calendarClientPorts'
import { useOptionalCalendarClients } from './CalendarClientsContext'

/** 「这一项还缺预期、而且现在能查」——N 与列表行尾按钮共用的唯一判据。 */
export const missingConsensus = (item: CalendarBackfillItemState): boolean =>
  item.item === 'consensus' && item.available && item.consensusPresent !== true

/**
 * **一天里「缺预期」的那几条**（2026-12-10 Chief 定的第 ④ 个触发点）。
 *
 * 为什么要有这个 hook：那行的 `N` 与点开后列表里的行必须**是同一批**。所以两边都从这个读口
 * 拿同一份 `events`（判据在主进程 `manualBackfillItemsOf`，界面不重算）——数字与列表要么一起对，
 * 要么一起错，不会出现「写 3 条、点开 2 条」。
 *
 * 只给「有入口」的项：`available:false` 的分项不进计数（那一条就不该有查询，也就不算缺口）。
 */
export type CalendarBackfillDayGap = Readonly<{
  /** 这一天里「预期还缺、且现在可查」的事件数——就是这个 N。 */
  count: number
  /** 某个事件的「市场预期」那一项（没有就不给）；列表行尾那颗按钮按它画三态。 */
  consensusOf: (eventKey: string) => CalendarBackfillItemState | undefined
}>

export type CalendarBackfillDayState = Readonly<{
  state: 'loading' | 'ready' | 'unavailable'
  gap: CalendarBackfillDayGap
}>

const CONSENSUS = 'consensus'

/** 事件的稳定键：国家|码|期次（与主进程 `calendarBackfillStateOf` 的身份同一套）。 */
export const calendarBackfillEventKeyOf = (input: Readonly<{ countryCode: string; metricKey: string
  periodKey: string }>): string => `${input.countryCode}|${input.metricKey}|${input.periodKey}`

export function useCalendarBackfillDay(
  date: string,
  client?: CalendarBackfillClientPort
): CalendarBackfillDayState {
  const injected = useOptionalCalendarClients()
  const resolved = client ?? injected?.macro
  if (resolved === undefined) throw new Error('calendar-client-provider-missing')
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [events, setEvents] = useState<readonly Readonly<{ key: string
    items: readonly CalendarBackfillItemState[] }>[]>([])
  useEffect(() => {
    let cancelled = false
    setState('loading')
    const input: CalendarBackfillDayInput = { date }
    void resolved.readCalendarBackfillDayState(input).then((result) => {
      if (cancelled) return
      if (result.state !== 'available') { setState('unavailable'); setEvents([]); return }
      setEvents(result.events.map((event) => ({ key: calendarBackfillEventKeyOf(event), items: event.items })))
      setState('ready')
    })
    return () => { cancelled = true }
  }, [resolved, date])

  /**
   * 「缺预期」的判据**只这一行**：这一格有入口、且现在还没有值。行尾按钮与这个 N 都用它
   * （`consensusOf` 返回的项由调用方按同一个条件过滤），不会出现「写 3 条、点开 2 条」。
   */
  const count = events.filter((event) => event.items.some(missingConsensus)).length
  return {
    state,
    gap: {
      count,
      consensusOf: (eventKey: string) => events.find((event) => event.key === eventKey)
        ?.items.find((item) => item.item === CONSENSUS)
    }
  }
}
