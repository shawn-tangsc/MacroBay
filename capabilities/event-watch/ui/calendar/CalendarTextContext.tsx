import { createContext, useContext, type ReactElement, type ReactNode } from 'react'

/**
 * 日历组件里需要解析文案键的地方统一从 context 拿解析器。
 *
 * 过渡期产品文案表仍在产品侧：挂载处把现有的 `useProductTextKey()` 作为 `resolveText` 传进来，
 * 能力包不持有文案表、也不另立文本端口。缺 provider 是开发期装配错误——直接抛具名错误，
 * 不让组件静默把键名印给读者。
 */
export type CalendarTextResolver = (key: string) => string

const CalendarTextContext = createContext<CalendarTextResolver | undefined>(undefined)

export function CalendarTextProvider({ resolveText, children }: Readonly<{
  resolveText: CalendarTextResolver
  children: ReactNode
}>): ReactElement {
  return <CalendarTextContext.Provider value={resolveText}>{children}</CalendarTextContext.Provider>
}

export function useCalendarText(): CalendarTextResolver {
  const resolveText = useContext(CalendarTextContext)
  if (resolveText === undefined) throw new Error('calendar-text-provider-missing')
  return resolveText
}
