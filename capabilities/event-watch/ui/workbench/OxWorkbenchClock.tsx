import { useCallback, useLayoutEffect, useRef, type ReactElement } from 'react'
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
  usePolicyPathReading
} from '@capabilities/macro-research/ui'
import type { MacroIndicatorCardFact } from '@capabilities/event-watch/browser'

import { ClockCardSlot } from '../clock/ClockCardSlot'
import { calendarDisplayDate } from '../calendar/economicCalendarDayModel'
import { readMonthOnce } from '../calendar/monthReadOnce'
import { useCurveReleaseEvents } from '../calendar-page/useCurveReleaseEvents'
import { marketCalendarClient } from '../read/marketCalendarClient'
import { useOxWorkbenchActive } from './oxWorkbenchMotion'

import type { OxWorkbenchText } from '../../i18n/oxWorkbenchText'

const EMPTY_FACTS: readonly MacroIndicatorCardFact[] = []

const cellEnabledIo = {
  read: () => cellEnabledClient.read(),
  readSelection: () => cellEnabledClient.readSelection()
}

/**
 * 核心指标钟表：直接复用看板那一个 `ClockCardSlot`（`ClockCard`），数据走看板同一组读口。
 *
 * 四类名字牌是真按钮：悬停 / 聚焦弹出与看板相同的浮层（下一期、已发布值、盘口）。
 * 工作台里的钟表只做展示：卡自带的日历入口也不渲染（用户 2026-12-23 确认不要），
 * 不接任何抽屉；工作台只负责外框标题与按容器等比缩放，卡本身一个像素都不重画。
 */
export function OxWorkbenchClock(props: Readonly<{ text: OxWorkbenchText['clock']; nowIso: string; facts?: readonly MacroIndicatorCardFact[] }>): ReactElement {
  const { text, nowIso } = props
  const language = useShellLanguage()
  const locale = language === 'en-US' ? 'en-US' : 'zh-CN'
  const timeZone = useShellTimeZone()
  const active = useOxWorkbenchActive()
  const today = calendarDisplayDate(nowIso, timeZone)
  const readCalendarMonth = useCallback((month: string, asOf: string) =>
    readMonthOnce(marketCalendarClient, { month, locale: language === 'en-US' ? 'en' : 'zh', asOf }), [language])

  // 格级启停与看板同一份存储：读者在看板关掉的格，工作台也不读；源级状态由读数本身承担。
  const cellState = useDashboardCellEnabled({ io: cellEnabledIo })
  /**
   * 格级启停还没读回来时不挡读数：默认按启用读（与看板「读失败＝沿用上一次、首次即全启用」同一方向）。
   * 读回来后若读者关了这一格，下一次渲染改成 not-enabled。主进程忙时这一步可能等 7 秒超时，
   * 之前把 policy/facts 全挂在它后面，钟表会一直停在「读取中」。
   */
  const policyDecision = (cellKey: 'probability' | 'fed'): CellReadDecision => {
    const cellId = dashboardCellId('policy-path', cellKey)
    const sourceId = cellState.selections[cellId] ?? cellSourceChoices('policy-path', cellKey)[0]
    if (cellState.ready && !isCellEnabled(cellState.cells, cellId)) return { kind: 'not-enabled' }
    return sourceId === undefined ? { kind: 'not-enabled' } : { kind: 'read', sourceId, explicit: false }
  }
  const probability = policyDecision('probability')
  const fed = policyDecision('fed')
  const readsReady = active
  const policyCellsRead = probability.kind === 'read' && fed.kind === 'read'
  // 跨分钟换一次 revision：读失败不是等 10 分钟，下一分钟随快照一起重试；政策/事实也跟当天回填同步。
  const minuteRevision = Number.isFinite(Date.parse(nowIso)) ? Math.floor(Date.parse(nowIso) / 60_000) : 0
  const policyPathRead = usePolicyPathReading(policyPathReadingClient, readsReady && policyCellsRead, minuteRevision)
  const policyPath = policyPathRead.result
  const clockFacts = props.facts ?? EMPTY_FACTS
  const releaseEvents = useCurveReleaseEvents({
    enabled: active,
    readCalendarMonth,
    locale,
    // 工作台不画曲线：钟表只需「今天有没有发布」，用当前时刻做快照上界，别被政策读数那一次的
    // 旧 asOf 挡住（当天新写入/回填的行会被 asOf 可见性过滤掉）。
    asOf: nowIso,
    ...(policyPath?.state === 'available' ? { reading: policyPath.reading } : {})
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
    <section className="clock-panel" id="clockPanel">
      <div className="panel-h">
        <h2>{text.title}</h2>
      </div>
      <div className="clock-area" id="clockArea" ref={areaRef}>
        <div className="clock-scale" id="clockScale" ref={wrapRef}>
          <div className="ox-clock-card" ref={cardRef}>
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
              onOpenDrawer={() => undefined}
              resolveKey={resolveKey}
              readCalendarMonth={readCalendarMonth}
              hideCalendarAction
            />
          </div>
        </div>
      </div>
    </section>
  )
}
