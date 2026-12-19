import { createContext, useContext, type ReactElement, type ReactNode } from 'react'

import type { CalendarMacroClientPort, CalendarMarketClientPort } from './calendarClientPorts'

/**
 * 日历组件/hook 需要读写的客户端由挂载处注入。
 *
 * 本轮 `desktop/shared/ipc` 的客户端仍留产品：产品旧路径的转发壳把现有客户端包成 provider，
 * 能力包内不 import 产品、不出现产品 id。缺 provider 是开发期装配错误——直接抛具名错误，
 * 不让组件静默退回一个编出来的实现。
 */
export type CalendarClients = Readonly<{
  macro: CalendarMacroClientPort
  market: CalendarMarketClientPort
}>

const CalendarClientsContext = createContext<CalendarClients | undefined>(undefined)

export function CalendarClientsProvider({ macro, market, children }: Readonly<{
  macro: CalendarMacroClientPort
  market: CalendarMarketClientPort
  children: ReactNode
}>): ReactElement {
  return <CalendarClientsContext.Provider value={{ macro, market }}>{children}</CalendarClientsContext.Provider>
}

export function useCalendarClients(): CalendarClients {
  const clients = useContext(CalendarClientsContext)
  if (clients === undefined) throw new Error('calendar-clients-provider-missing')
  return clients
}

/** 组件已有显式 client prop 时用它：没传才要求 provider，避免「传了 client 仍抛错」。 */
export function useOptionalCalendarClients(): CalendarClients | undefined {
  return useContext(CalendarClientsContext)
}
