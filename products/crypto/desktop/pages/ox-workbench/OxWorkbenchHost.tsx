import { useCallback, useMemo, useState, type ReactElement } from 'react'

import { OxWorkbenchPageEntry, marketCalendarClient, readMonthOnce, useCurveReleaseEvents } from '@capabilities/event-watch/ui'
import {
  MacroIndicatorDrawer,
  policyPathReadingClient,
  useMacroIndicatorFacts,
  usePolicyPathReading
} from '@capabilities/macro-research/ui'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { productText } from '../../shared/i18n/productText'
import { macroIndicatorDrawerSlots } from '../intelligence/macroIndicatorDrawerSlots'

/**
 * 丑牛工作台 + 看板同款「关键指标」抽屉：工作台的钟表点开与看板时钟点开是同一只
 * MacroIndicatorDrawer（利率数学期望、PCE/CPI/就业卡、迷你日历），数据也走看板同一组读口。
 */
export function OxWorkbenchHost(): ReactElement {
  const language = useShellLanguage()
  const locale = language === 'en-US' ? 'en-US' : 'zh-CN'
  const portalText = productText[language].pages.intelligence.portal
  const [open, setOpen] = useState(false)
  const readCalendarMonth = useCallback((month: string, asOf: string) =>
    readMonthOnce(marketCalendarClient, { month, locale: language === 'en-US' ? 'en' : 'zh', asOf }), [language])
  const policyPathRead = usePolicyPathReading(policyPathReadingClient, open)
  const cardFactsRead = useMacroIndicatorFacts(open)
  const policyPath = policyPathRead.result
  const asOf = policyPath?.state === 'available' ? policyPath.asOf : undefined
  const releaseEvents = useCurveReleaseEvents({
    enabled: open && asOf !== undefined,
    readCalendarMonth,
    locale: language,
    ...(asOf === undefined ? {} : { asOf }),
    ...(policyPath?.state === 'available' ? { reading: policyPath.reading } : {})
  })
  const drawerNow = useMemo(() => new Date().toISOString(), [open])
  const facts = cardFactsRead.result?.state === 'available' ? cardFactsRead.result.facts : undefined
  return (
    <>
      <OxWorkbenchPageEntry onOpenClock={() => setOpen(true)} />
      <MacroIndicatorDrawer
        open={open}
        locale={locale}
        policyText={portalText.dashboard.policyPath}
        slots={macroIndicatorDrawerSlots}
        hideOxContent
        {...(policyPath?.state === 'available' ? { policyReading: policyPath.reading } : {})}
        onRetryPolicy={policyPathRead.reload}
        releaseEvents={releaseEvents}
        {...(facts === undefined ? {} : { cardFacts: facts })}
        {...(cardFactsRead.result?.state === 'unavailable' ? { cardFactsUnreadable: true } : {})}
        now={drawerNow}
        readCalendarMonth={readCalendarMonth}
        onConfigure={() => undefined}
        onClose={() => setOpen(false)}
      />
    </>
  )
}
