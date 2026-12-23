import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { Maximize2 } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { intelligenceSourcesText } from '@capabilities/data-sources/browser'
import type { CellReadDecision } from '@platform/contracts/cellReadDecision'
import {
  cellEnabledClient,
  cellSourceChoices,
  dashboardCellId,
  isCellEnabled,
  useDashboardCellEnabled
} from '@capabilities/data-sources/ui'
import { policyPathText } from '@capabilities/macro-research/browser'
import {
  policyPathReadingClient,
  useMacroIndicatorFacts,
  usePolicyPathReading
} from '@capabilities/macro-research/ui'

import { ClockCardSlot } from '../clock/ClockCardSlot'
import { calendarDisplayDate } from '../calendar/economicCalendarDayModel'
import { readMonthOnce } from '../calendar/monthReadOnce'
import { useCurveReleaseEvents } from '../calendar-page/useCurveReleaseEvents'
import { marketCalendarClient } from '../read/marketCalendarClient'
import { useOxWorkbenchActive } from './oxWorkbenchMotion'

import type { OxWorkbenchText } from '../../i18n/oxWorkbenchText'

const cellEnabledIo = {
  read: () => cellEnabledClient.read(),
  readSelection: () => cellEnabledClient.readSelection()
}

/**
 * 核心指标钟表：直接复用看板那一个 `ClockCardSlot`（`ClockCard`），数据走看板同一组读口。
 *
 * 四类名字牌是真按钮：悬停 / 聚焦弹出与看板相同的浮层（下一期、已发布值、盘口）。
 * 工作台只负责外框（面板标题、展开入口）与按容器等比缩放；卡本身一个像素都不重画。
 */
export function OxWorkbenchClock(props: Readonly<{ text: OxWorkbenchText['clock']; onOpen?: () => void }>): ReactElement {
  const { text, onOpen } = props
  const language = useShellLanguage()
  const locale = language === 'en-US' ? 'en-US' : 'zh-CN'
  const timeZone = useShellTimeZone()
  const active = useOxWorkbenchActive()
  const [nowIso, setNowIso] = useState(() => new Date().toISOString())
  useEffect(() => {
    if (!active) return undefined
    setNowIso(new Date().toISOString())
    const timer = setInterval(() => { setNowIso(new Date().toISOString()) }, 60_000)
    return () => { clearInterval(timer) }
  }, [active])
  const today = calendarDisplayDate(nowIso, timeZone)
  const readCalendarMonth = useCallback((month: string, asOf: string) =>
    readMonthOnce(marketCalendarClient, { month, locale: language === 'en-US' ? 'en' : 'zh', asOf }), [language])

  // 格级启停与看板同一份存储：读者在看板关掉的格，工作台也不读；源级状态由读数本身承担。
  const cellState = useDashboardCellEnabled({ io: cellEnabledIo })
  const policyDecision = (cellKey: 'probability' | 'fed'): CellReadDecision => {
    const cellId = dashboardCellId('policy-path', cellKey)
    if (!cellState.ready || !isCellEnabled(cellState.cells, cellId)) return { kind: 'not-enabled' }
    const sourceId = cellState.selections[cellId] ?? cellSourceChoices('policy-path', cellKey)[0]
    return sourceId === undefined ? { kind: 'not-enabled' } : { kind: 'read', sourceId, explicit: false }
  }
  const probability = policyDecision('probability')
  const fed = policyDecision('fed')
  const readsReady = active && cellState.ready
  const policyCellsRead = probability.kind === 'read' && fed.kind === 'read'
  const policyPathRead = usePolicyPathReading(policyPathReadingClient, readsReady && policyCellsRead)
  const cardFactsRead = useMacroIndicatorFacts(readsReady)
  const policyPath = policyPathRead.result
  const clockFacts = cardFactsRead.result?.state === 'available' ? cardFactsRead.result.facts : []
  const releaseEvents = useCurveReleaseEvents({
    enabled: active,
    readCalendarMonth,
    locale,
    ...(policyPath?.state === 'available' ? { asOf: policyPath.asOf, reading: policyPath.reading } : {})
  })

  const sourceNames = intelligenceSourcesText[locale].sourceNames as Readonly<Record<string, string>>
  const resolveKey = useCallback((key: string): string => {
    const sourcePrefix = 'settings.intelligenceSources.sourceNames.'
    if (key.startsWith(sourcePrefix)) return sourceNames[key.slice(sourcePrefix.length)] ?? key.slice(sourcePrefix.length)
    switch (key) {
      case 'pages.intelligence.portal.data.enableSources': return text.enableSources
      case 'pages.intelligence.portal.data.configureSources': return text.configureSources
      case 'pages.intelligence.portal.data.unreadable': return text.unreadable
      case 'pages.intelligence.portal.data.retry': return text.retry
      case 'pages.intelligence.portal.calendarCard.openCalendar': return text.openCalendar
      default: return key
    }
  }, [sourceNames, text])

  const areaRef = useRef<HTMLDivElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const area = areaRef.current
    const wrap = wrapRef.current
    const card = cardRef.current
    if (area === null || wrap === null || card === null) return undefined
    const fitClock = (): void => {
      const k = Math.min(1, area.clientWidth / 252, area.clientHeight / 248)
      if (!Number.isFinite(k) || k <= 0) return
      wrap.style.width = `${252 * k}px`
      wrap.style.height = `${248 * k}px`
      card.style.transform = `scale(${k})`
    }
    fitClock()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(fitClock)
      observer.observe(area)
      return () => { observer.disconnect() }
    }
    window.addEventListener('resize', fitClock)
    return () => { window.removeEventListener('resize', fitClock) }
  }, [])

  return (
    <section className="panel clock-panel" id="clockPanel">
      <div className="panel-h">
        <h2>{text.title}</h2>
        {onOpen === undefined ? null : (
          <IconButton
            ariaLabelKey="oxWorkbench.clock.open"
            icon={Maximize2}
            onSelect={() => onOpen()}
            resolveText={(key) => key === 'oxWorkbench.clock.open' ? text.open : key}
            size="sm"
            variant="plain"
          />
        )}
      </div>
      <div className="clock-area" id="clockArea" ref={areaRef}>
        <div className="clock-scale" id="clockScale" ref={wrapRef}>
          <div className={onOpen === undefined ? 'ox-clock-card ox-clock-no-action' : 'ox-clock-card'} ref={cardRef}>
            <ClockCardSlot
              locale={locale}
              text={{ policyPath: policyPathText[locale] }}
              today={today}
              nowIso={nowIso}
              events={releaseEvents}
              facts={clockFacts}
              {...(policyPath?.state === 'available' ? { reading: policyPath.reading } : {})}
              policyUnavailable={policyPath?.state === 'unavailable'}
              reloadPolicy={policyPathRead.reload}
              probability={probability}
              fed={fed}
              onOpenDrawer={() => onOpen?.()}
              resolveKey={resolveKey}
              readCalendarMonth={readCalendarMonth}
            />
          </div>
        </div>
      </div>
    </section>
  )
}
