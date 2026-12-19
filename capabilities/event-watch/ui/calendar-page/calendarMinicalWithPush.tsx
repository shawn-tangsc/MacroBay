import type { ComponentProps, ReactElement } from 'react'

import { MiniReleaseCalendar, type MiniReleaseCalendarText } from '../calendar/MiniReleaseCalendar'
import { useCalendarPushUpcoming, type CalendarPushUpcomingCopy } from './useCalendarPushUpcoming'
import type { CalendarPushReadiness, CalendarPushUpcomingView } from '../economic-calendar/calendarClientPorts'

/**
 * 迷你日历 + 手动播报状态机：能力包只画月格与按钮；通道就绪度与发送动作由产品挂载处注入。
 */
export function MiniReleaseCalendarWithPush({ locale, text, readiness, pushUpcoming, ...rest }: Readonly<{
  locale: 'zh-CN' | 'en-US'
  text: MiniReleaseCalendarText & Readonly<{ minicalTools: CalendarPushUpcomingCopy }>
  readiness: CalendarPushReadiness
  pushUpcoming: () => Promise<CalendarPushUpcomingView>
} & Omit<ComponentProps<typeof MiniReleaseCalendar>, 'text' | 'push'>>): ReactElement {
  const push = useCalendarPushUpcoming({ locale, text: text.minicalTools, readiness, pushUpcoming })
  return <MiniReleaseCalendar {...rest} text={text} push={push} />
}
