import { useCallback, useEffect, useRef, useState } from 'react'

import type {
  CalendarBackfillIdentity, CalendarBackfillItem, CalendarBackfillItemState
} from '@capabilities/event-watch/browser'
import type { CalendarBackfillClientPort } from './calendarClientPorts'
import { useOptionalCalendarClients } from './CalendarClientsContext'

/**
 * **详情里三行查询入口的取数与轮询**（用户 2026-12-10）。
 *
 * 三件事只在这里做：
 * ① 开抽屉时问一次主进程「这一条哪几项现在有入口、各自什么状态」——**显示判据由主进程给**，
 *    界面不自己拼第二份（判据与入队判据是同一处 `manualBackfillItemsOf`）；
 * ② 读者按一下 → 走同一个端口（主进程把它放进自动那条队列） → 立刻用回来的三态刷新行尾；
 * ③ 有 `queued` 的项才轮询，全落地就停——没有排队项时不发请求（抽屉开着不等于一直问）。
 *
 * 轮询靠 `setTimeout` 链而**不是**把每次渲染现算的 now 放进依赖：后者每帧都会重设状态
 * （月读那次就是这么刷爆的）。这里的依赖只有身份键与一个自增计数。
 */
export const calendarBackfillPoll = Object.freeze({
  /** 作业一拍大约一分钟；4 秒问一次足够看到变化，又不至于把库读炸。 */
  intervalMs: 4_000,
  /** 最多问这么多次就停：一条卡住的任务不该让抽屉永远在问（行尾仍显示「排队中」）。 */
  maximumPolls: 45
})

export type CalendarBackfillItemView = Readonly<{
  available: boolean
  state: CalendarBackfillItemState['state']
  domain?: string
  consensusKept?: boolean
}>

export type CalendarBackfillController = Readonly<{
  /** 这一项现在能不能点、点完什么样；没拿到（不可用/还没读）就是 `undefined`。 */
  itemOf: (item: CalendarBackfillItem) => CalendarBackfillItemView | undefined
  /** 派一次：不传就是「现在该查的那几项全查」；回实际入队条数。 */
  request: (items?: readonly CalendarBackfillItem[]) => Promise<number>
}>

const identityKeyOf = (identity: CalendarBackfillIdentity | undefined): string | undefined =>
  identity === undefined ? undefined : `${identity.countryCode}|${identity.metricKey}|${identity.periodKey}`

function identityOf(key: string): CalendarBackfillIdentity {
  const [countryCode, metricKey, periodKey] = key.split('|') as [string, string, string]
  return { countryCode, metricKey, periodKey }
}

export function useCalendarBackfill(input: Readonly<{
  identity?: CalendarBackfillIdentity
  client?: CalendarBackfillClientPort
}>): CalendarBackfillController {
  const injected = useOptionalCalendarClients()
  const client = input.client ?? injected?.macro
  if (client === undefined) throw new Error('calendar-client-provider-missing')
  const identityKey = identityKeyOf(input.identity)
  const [items, setItems] = useState<Readonly<Partial<Record<CalendarBackfillItem, CalendarBackfillItemView>>>>({})
  const [tick, setTick] = useState(0)
  const polls = useRef(0)

  useEffect(() => {
    polls.current = 0
    if (identityKey === undefined) { setItems({}); return }
    let cancelled = false
    void client.readCalendarBackfillState({ identity: identityOf(identityKey) }).then((result) => {
      if (cancelled) return
      if (result.state !== 'available') { setItems({}); return }
      setItems(Object.fromEntries(result.items.map((entry) => [entry.item, viewOf(entry)])))
    })
    return () => { cancelled = true }
  }, [client, identityKey, tick])

  const queued = Object.values(items).filter((entry) => entry?.state === 'queued').length
  useEffect(() => {
    if (queued === 0) return
    if (polls.current >= calendarBackfillPoll.maximumPolls) return
    const timer = setTimeout(() => {
      polls.current += 1
      setTick((value) => value + 1)
    }, calendarBackfillPoll.intervalMs)
    return () => clearTimeout(timer)
  }, [queued, tick])

  const request = useCallback(async (requested?: readonly CalendarBackfillItem[]): Promise<number> => {
    if (identityKey === undefined) return 0
    polls.current = 0
    const result = await client.requestCalendarBackfill({
      identity: identityOf(identityKey), ...(requested === undefined ? {} : { items: requested }) })
    if (result.state === 'available') {
      setItems(Object.fromEntries(result.items.map((entry) => [entry.item, viewOf(entry)])))
    } else {
      // 派不出去时把行尾刷成「没查到」没有意义（那会撒谎）：保持原状，只把计数回去。
      setTick((value) => value + 1)
    }
    return result.enqueued
  }, [client, identityKey])

  const itemOf = useCallback((item: CalendarBackfillItem): CalendarBackfillItemView | undefined => items[item], [items])
  return { itemOf, request }
}

function viewOf(entry: CalendarBackfillItemState): CalendarBackfillItemView {
  return Object.freeze({
    available: entry.available,
    state: entry.state,
    ...(entry.domain === undefined ? {} : { domain: entry.domain }),
    ...(entry.consensusKept === true ? { consensusKept: true } : {})
  })
}
