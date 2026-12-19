/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/calendar-page/`。 */
import type { ComponentProps, ReactElement } from 'react'
import { MiniReleaseCalendarWithPush as CapabilityMiniReleaseCalendarWithPush } from '@capabilities/event-watch/ui'
import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'
import { useAnalysisConclusionSendReadiness } from './useAnalysisConclusionSendReadiness'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'

export function MiniReleaseCalendar({
  locale, text, ...rest
}: Readonly<{
  locale: 'zh-CN' | 'en-US'
  text: MacroIndicatorDrawerText
} & Omit<ComponentProps<typeof CapabilityMiniReleaseCalendarWithPush>, 'text' | 'readiness' | 'pushUpcoming' | 'locale'>>): ReactElement {
  const readiness = useAnalysisConclusionSendReadiness({ open: true })
  return <CapabilityMiniReleaseCalendarWithPush {...rest} locale={locale} text={text}
    readiness={readiness} pushUpcoming={() => macroEconomicCalendarClient.pushUpcomingToPhone()} />
}
