import type { ComponentProps } from 'react'

import { MiniReleaseCalendar as CapabilityMiniReleaseCalendar } from '@capabilities/event-watch/ui'
import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'
import { useCalendarPushUpcoming } from './useCalendarPushUpcoming'

/**
 * 产品挂载处：把产品侧的手动播报状态机（IPC + 通道判据）算好后注入能力包的迷你日历。
 * 能力包只画月格与按钮，不持有 IPC client。
 */
export function MiniReleaseCalendar({
  locale, text, ...rest
}: Readonly<{
  locale: 'zh-CN' | 'en-US'
  text: MacroIndicatorDrawerText
} & Omit<ComponentProps<typeof CapabilityMiniReleaseCalendar>, 'text' | 'push'>>): React.ReactElement {
  const push = useCalendarPushUpcoming({ open: true, locale, text: text.minicalTools })
  return <CapabilityMiniReleaseCalendar {...rest} text={text} push={push} />
}
