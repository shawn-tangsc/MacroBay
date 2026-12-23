import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import { ErrorBoundary } from '@platform/ui/components/error-boundary'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'

import { productText } from '../../shared/i18n/productText'
import { intelligenceSentimentOptionsCardClient } from '@capabilities/sentiment/ui'
import { intelligenceFundingRateHistoryClient, intelligenceOpenInterestClient } from '@capabilities/derivatives/ui'
import { collectCapitalConditionsSources, intelligenceCapitalConditionsClient } from '@capabilities/funds-ledger/ui'
import { runCapitalConditionsSourceNow } from '../../features/industry/capital-conditions/runCapitalConditionsSourceNow'
import { cellEnabledClient } from '@capabilities/data-sources/ui'
import { CryptoIntelligenceDashboard } from './CryptoIntelligenceDashboard'
import { DailyBriefingPage } from '@capabilities/briefing/ui'
import { settingsHubEntryFromShellNavigation, type SettingsHubPageRequest } from './settingsHubEntry'
import { openSettingsHub as openSettingsHubRequest, type SettingsHubEntryId } from '@capabilities/settings-hub/ui'
import { SettingsHubHost } from '../../shared/settings/SettingsHubMount'
import { DailyBriefingGeneratedBanner } from '@capabilities/briefing/ui'
import { openWebSearchSettings } from '../../shared/navigation/productShellNavigation'
import { MarketAnalysisDashboardLayout } from './MarketAnalysisDashboardLayout'
import { SelectedCalendarEventDrawer } from '@capabilities/event-watch/ui'
import { readMonthOnce } from '@capabilities/event-watch/ui'
import {
  createMacroRatesSnapshotClient,
  intelligenceMacroSeriesReadingsClient,
  type CalendarDrawerRequest
} from '@capabilities/macro-research/ui'
import { CalendarClientsProvider, CalendarTextProvider, createCalendarCardReactionReader, macroEconomicCalendarClient, marketCalendarClient, renderSelectedCalendarEventBody as renderCapabilitySelectedCalendarEventBody } from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../shared/i18n/productTextKey'

import './intelligence.css'
import {
  createCrossAssetObservationClient,
  createDashboardFeedStatusClient,
  createMacroMarketSnapshotClient,
  marketDivergenceClient
} from '@capabilities/market-watch/ui'

function SelectedCalendarEventBodyShell({ input }: {
  input: Parameters<typeof renderCapabilitySelectedCalendarEventBody>[0]
}): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}>{renderCapabilitySelectedCalendarEventBody(input)}</CalendarTextProvider>
  </CalendarClientsProvider>
}

function renderSelectedCalendarEventBody(input: Parameters<typeof renderCapabilitySelectedCalendarEventBody>[0]): ReactElement {
  return <SelectedCalendarEventBodyShell input={input} />
}

const crossAssetClient = createCrossAssetObservationClient()
/**
 * 日历卡片那一行「±30 分」反应：跨资产那条已有查询（24h、5 分钟档），以事件 +30 分钟为终点读一次。
 * 组合在这里，因为只有页面同时拥有这两个客户端。
 */
const readCalendarCardReaction = createCalendarCardReactionReader(crossAssetClient.query)
const macroMarketClient = createMacroMarketSnapshotClient()
const macroRatesClient = createMacroRatesSnapshotClient()
// 卡底「外部资金条件」的四条日频序列（用户 2026-12-13 方案 C）。
const leadReadingsClient = intelligenceMacroSeriesReadingsClient
const dashboardFeedStatusClient = createDashboardFeedStatusClient()

export default function IntelligencePage(): React.ReactElement {
  return (
    /*
      * 一个 hook 抛错不许把整页变白（2026-12-04 真机：`view.groups is not iterable` 让整棵 Body 卸载，
      * 读者只剩一个加载圈，什么都做不了）。这一层兜住 Body 自身；下面每一块再各自兜一层，
      * 让「一块坏」只换那一块。
      */
    <ErrorBoundary scope="intelligence-page">
      <IntelligencePageBody />
    </ErrorBoundary>
  )
}

function IntelligencePageBody(): React.ReactElement {
  /**
   * 格级启停的读口**必须是一个稳定引用**：`useDashboardCellEnabled` 的 effect 依赖它，而这里原先写的是
   * 内联对象字面量——每次渲染都是新对象 ⇒ 每次渲染都重跑 effect ⇒ 重读两次 IPC ⇒ 回写 state ⇒ 再渲染。
   * 一次进入因此要走十几轮，2.8 秒里绝大部分是这个循环（2026-12-07 实测 2840.6ms / 3051ms）。
   *
   * 客户端本身就是单例，包一层不改变语义，只是让引用不再随渲染变化。
   */
  const cellEnabledIo = useMemo(
    () => ({ read: () => cellEnabledClient.read(), readSelection: () => cellEnabledClient.readSelection() }),
    []
  )
  const pageActive = usePageActive()
  const language = useShellLanguage()
  const text = productText[language].pages.intelligence.portal
  const now = useCallback(() => new Date(), [])
  const [settingsHubRequest, setSettingsHubRequest] = useState<SettingsHubPageRequest | undefined>(undefined)
  const [settingsHubOpen, setSettingsHubOpen] = useState(false)
  const settingsHubRequestKey = useRef(0)
  const handleSettingsHubRequest = useCallback((request: Readonly<{ entry: SettingsHubEntryId; settingId?: string; focusTarget?: string }>): void => {
    settingsHubRequestKey.current += 1
    setSettingsHubRequest({
      key: settingsHubRequestKey.current,
      entry: request.entry,
      ...(request.settingId === undefined ? {} : { settingId: request.settingId }),
      ...(request.focusTarget === undefined ? {} : { focusTarget: request.focusTarget })
    })
    setSettingsHubOpen(true)
    setActiveView('dashboard')
  }, [])
  const closeSettingsHub = useCallback(() => { setSettingsHubOpen(false) }, [])
  /** 设置中心入口：经产品根宿主打开的同一只 settings-hub 抽屉（壳层与模块设置面都在 settings-hub）。 */
  const openSettingsHub = useCallback((entry: SettingsHubEntryId = 'sources'): void => {
    openSettingsHubRequest({ entry })
  }, [])

  /** 壳层的「去设置」跳转：只认自己的产品与已知落点，映射到 settings-hub 的入口。 */
  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<{ settingsDrawer?: { productId?: string; menuId?: string } }>).detail
      const entry = settingsHubEntryFromShellNavigation(detail?.settingsDrawer)
      if (entry === undefined) return
      openSettingsHub(entry)
    }
    window.addEventListener('app-shell:navigate', handler)
    return () => window.removeEventListener('app-shell:navigate', handler)
    // 只订阅一次：处理器只调 setState，不读 props/state 快照。
  }, [])
  /**
   * 打开「情报」直接落在看板。旧智能体选择页已按用户 2026-12-21 指示删除；
   * 无数据/未启用态由看板自己的状态面承担，不再有 portal 分支。
   */
  const [activeView, setActiveView] = useState<'dashboard' | 'briefing'>('dashboard')
  /** 时间轴那一行点进来时要打开的那一期（不指定＝今天那一期）。 */
  const [briefingInitialEdition, setBriefingInitialEdition] = useState<Readonly<{ editionDate: string; periodId: string }> | undefined>(undefined)
  /**
   * 打开日历抽屉的**唯一入口**（旧日历页已删，日历只剩这一扇抽屉）。
   *
   * 三个入口都走这里：看板那张日历卡的图标（它指着自己正在看的那个月）、行上的「在日历中打开」
   * （再加一条 `eventKey`）、右栏发布日历的图标。抽屉挂在 `CryptoIntelligenceDashboard` 里，
   * 页面层只递一个请求——序号加一 = 请它打开，`month` / `eventKey` 是这一次要落到的位置，
   * 不再只是「打开一下」：读者点了 3 月那张卡却看到 11 月，就是这个参数被丢掉造成的。
   */
  const [calendarDrawerRequest, setCalendarDrawerRequest] = useState<CalendarDrawerRequest>({ seq: 0 })
  const openCalendar = (month?: string, eventKey?: string): void => {
    setCalendarDrawerRequest((previous) => ({
      seq: previous.seq + 1,
      ...(month === undefined ? {} : { month }),
      ...(eventKey === undefined ? {} : { eventKey })
    }))
  }
  /**
   * The 0xRouter month, paged, in the reader's language.
   *
   * Built here because the page owns both the locale and the client, and injected into the surfaces
   * that need it — the chart's event lines and the event drawer's fallback. Stable identity on
   * purpose: the chart keys its calendar read off it, and a new function per render would re-read a
   * month of the provider's calendar on every render.
   */
  const readMarketMonth = useCallback(
    // `options` 只有读者的「重试」会带（`retry: true`）：同一个月的失败在 5 秒窗口内不再重发 IPC，
    // 但读者按下的重试必须立刻真读（Chief 2026-12-10 止血流）。
    (month: string, asOf: string, options?: { retry?: boolean }) =>
      readMonthOnce(marketCalendarClient, { month, locale: language === 'en-US' ? 'en' : 'zh', asOf }, options),
    [language]
  )
  // 图表竖线、曲线标注与抽屉**读同一次月查询**：整页（事件 + 来源状态）一起给，消费方各取所需。
  // 以前这里把它削成 `events` 再往下传，抽屉就永远拿不到「这条源已停止出数」。

  return (
    <div className="mi-intelligence-surface">
      {activeView === 'dashboard' ? (
        <DailyBriefingGeneratedBanner locale={language} text={text.dailyBriefingGeneratedBanner} failure={text.dashboard.dailyBriefing.failureSentences} />
      ) : null}
      {activeView === 'briefing' ? (
        <ErrorBoundary scope="intelligence-briefing">
        <DailyBriefingPage
          {...(briefingInitialEdition === undefined ? {} : { initialEdition: briefingInitialEdition })}
          locale={language}
          text={text.dashboard.dailyBriefing}
          eventTitles={text.analysisWorkspace.readableNames.eventName}
          onBack={() => setActiveView('dashboard')}
          onConfigureSources={() => openSettingsHub('sources')}
          onConfigureWebSearch={openWebSearchSettings}
          onOpenSettings={() => openSettingsHub('module:briefing')}
        />
        </ErrorBoundary>
      ) : (
        <ErrorBoundary scope="intelligence-dashboard">
        <MarketAnalysisDashboardLayout
          onOpenDailyBriefing={edition => { setBriefingInitialEdition(edition); setActiveView('briefing') }}
          onOpenSettings={() => openSettingsHub('module:intelligence')}
          onOpenCalendar={openCalendar}
          text={text}
          locale={language}
          // The one event-title list the product keeps, read here because the page entry owns the
          // locale: the cross-asset panel names its lines with it instead of growing a second copy.
          calendarEventTitles={text.analysisWorkspace.readableNames.eventName}
          // The chart's event lines read both calendar routes; the provider's is injected here.
          readCalendarMonth={readMarketMonth}
          // 卡片上一行「±30 分」反应（原型 ④）：读法在 `calendarCardReaction.ts` 里，页面只给客户端。
          readCalendarReaction={readCalendarCardReaction}
          // The calendar's own detail surface, injected: the cross-asset feature never learns the
          // calendar's text contract, and clicking a line here opens exactly what the calendar opens.
          renderEventDetailDrawer={(selection, onClose) => <SelectedCalendarEventDrawer
            client={macroEconomicCalendarClient}
            key={selection.eventKey}
            now={now}
            onClose={onClose}
            readMarketMonth={readMarketMonth}
            selection={selection}
          >
            {(body) => renderSelectedCalendarEventBody({
              body, selection, now, client: macroEconomicCalendarClient, text: text.calendar, onClose
            })}
          </SelectedCalendarEventDrawer>}
        >
        <CryptoIntelligenceDashboard
          /* 格级启停：与抽屉、设置页**同一个单例**（一份存储），页面构造一次往下传。 */
          cellEnabledIo={cellEnabledIo}
          locale={language}
          onOpenBriefing={(edition) => { setBriefingInitialEdition(edition); setActiveView('briefing') }}
          client={macroEconomicCalendarClient}
          sentimentOptionsClient={intelligenceSentimentOptionsCardClient}
          fundingRateClient={intelligenceFundingRateHistoryClient}
          openInterestClient={intelligenceOpenInterestClient}
          divergenceClient={marketDivergenceClient}
          capitalConditionsClient={intelligenceCapitalConditionsClient}
          leadReadingsClient={leadReadingsClient}
          collectCapitalConditionsSources={() => collectCapitalConditionsSources(runCapitalConditionsSourceNow)}
          crossAssetClient={crossAssetClient}
          macroMarketClient={macroMarketClient}
          macroRatesClient={macroRatesClient}
          dashboardFeedStatusClient={dashboardFeedStatusClient}
          now={now}
          onConfigureSources={() => openSettingsHub('sources')}
          onManageSource={() => openSettingsHub('sources')}
          onSettingsHubClose={closeSettingsHub}
          settingsHubOpen={settingsHubOpen}
          settingsHubRequest={settingsHubRequest}
          openIndicatorDrawerRequest={calendarDrawerRequest}
          /* 时钟卡上面的「近 30 天仓位变化期」走这一份月读：**必须在这里交给它**，
             少这一行，卡里那条读口就是 undefined，环上的小方点与 ⓘ 清单永远为空
             （2026-11-30 真机就是这样：库里有 12-18 的结构日，环上一个点都没有）。 */
          readCalendarMonth={readMarketMonth}
          text={text.dashboard}
        />
        </MarketAnalysisDashboardLayout>
        </ErrorBoundary>
      )}
      {/* 产品根宿主：dashboard 与 briefing 两个视图共用；宿主挂载期间 openSettingsHub 返回 true。 */}
      <SettingsHubHost onRequest={handleSettingsHubRequest} active={pageActive} />
    </div>
  )
}
