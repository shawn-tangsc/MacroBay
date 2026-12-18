import { useCallback, useEffect, useMemo, useState } from 'react'

import { ErrorBoundary } from '@platform/ui/components/error-boundary'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { productText } from '../../shared/i18n/productText'
import { macroEconomicCalendarClient, marketCalendarClient } from '../../features/macro/economic-calendar'
import { intelligenceSentimentOptionsCardClient } from '../../shared/ipc/intelligenceSentimentOptionsCardClient'
import { intelligenceFundingRateHistoryClient, intelligenceOpenInterestClient } from '../../features/industry/positioning'
import { collectCapitalConditionsSources } from '@capabilities/funds-ledger/ui'
import { intelligenceCapitalConditionsClient } from '../../shared/ipc/intelligenceCapitalConditionsClient'
import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'
import { intelligenceMacroSeriesReadingsClient } from '../../shared/ipc/intelligenceMacroSeriesReadingsClient'
import { AgentPortal } from './AgentPortal'
import { useCryptoActivation } from './useCryptoActivation'
import { marketIntelligenceAgents } from './agentPortalModel'
import { cellEnabledClient } from '../../shared/ipc/cellEnabledClient'
import { CryptoIntelligenceDashboard } from './CryptoIntelligenceDashboard'
import { DailyBriefingPage } from './DailyBriefingPage'
import { DRAWER_MENUS, type ConfigDrawerMenu } from '../../settings/config-drawer/drawerPreviewRows'
import { businessFocusFromRequest, drawerSectionFromRequest, menuFromSettingsDrawer, normalizeConfigDrawerRequest, sourcesDataRequestFor, type OpenConfigDrawerRequest } from './configDrawerRequest'
import type { BusinessFocus } from '@capabilities/data-sources/ui'
import { DailyBriefingGeneratedBanner } from './DailyBriefingGeneratedBanner'
import { openWebSearchSettings } from '../../shared/navigation/productShellNavigation'
import { MarketAnalysisDashboardLayout } from './MarketAnalysisDashboardLayout'
import { SelectedCalendarEventDrawer } from '@capabilities/event-watch/ui'
import { renderSelectedCalendarEventBody } from './selectedCalendarEventBody'
import type { SourceFilter } from '@capabilities/data-sources/ui'
import { readMonthOnce } from '@capabilities/event-watch/ui'
import type { CalendarDrawerRequest } from './macroIndicatorDrawerModel'
import { createCalendarCardReactionReader } from './calendarCardReaction'

import { SampleModeProvider, useSampleMode } from './SampleModeProvider'
import { SampleModeBanner, type SampleModeBannerText } from './SampleModeBanner'
import { SampleWatermark } from './SampleWatermark'

import './intelligence.css'
import './sampleMode.css'
import { createCrossAssetObservationClient } from '../../shared/ipc/crossAssetObservationClient'
import { createDashboardFeedStatusClient } from '../../shared/ipc/dashboardFeedStatusClient'
import { createMacroMarketSnapshotClient } from '../../shared/ipc/macroMarketSnapshotClient'
import { createMacroRatesSnapshotClient } from '../../shared/ipc/macroRatesSnapshotClient'
import { marketDivergenceClient } from '../../shared/ipc/marketDivergenceClient'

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

/**
 * 示例模式的 Provider 必须在页面最外层：横幅、水印、入口和「现在」都从它来，
 * 面板本身不知道自己正在回放——它们只是照常调用既有客户端。
 */
export default function IntelligencePage(): React.ReactElement {
  return (
    <SampleModeProvider>
      {/*
        * 一个 hook 抛错不许把整页变白（2026-12-04 真机：`view.groups is not iterable` 让整棵 Body 卸载，
        * 读者只剩一个加载圈，什么都做不了）。这一层兜住 Body 自身；下面每一块再各自兜一层，
        * 让「一块坏」只换那一块。
        */}
      <ErrorBoundary scope="intelligence-page">
        <IntelligencePageBody />
      </ErrorBoundary>
    </SampleModeProvider>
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
  const language = useShellLanguage()
  const text = productText[language].pages.intelligence.portal
  const sample = useSampleMode()
  const sampleText = text.sampleMode
  const sampleNow = sample.now
  const { activation, sourceCounts, retry: retryActivation } = useCryptoActivation()
  /**
   * 配置抽屉的「请求打开」：入口在别的视图里（日报页 / 日历 / 门户），抽屉自己住在看板那一层。
   * 所以这里只 bump 一个**递增计数**——布尔表达不了「已经开着又点了一次」，而连点入口很常见。
   */
  const [configDrawerRequest, setConfigDrawerRequest] = useState(0)
  const [configDrawerMenu, setConfigDrawerMenu] = useState<ConfigDrawerMenu>('sources')
  /** 屏内定位（只随请求生效一次；读者自己点别的菜单/源后不再回拽）。 */
  const [configDrawerSourceId, setConfigDrawerSourceId] = useState<string | undefined>(undefined)
  /**
   * 「采集与数据」那屏的屏内定位（业务 / 模块卡 / 格）。
   *
   * 为什么单独一个状态：它描述的是**另一屏**里落到哪一项。原先只有「过滤器」这一个口头，
   * 于是日历/舆情的入口把 `'calendar'` 当筛选传下来，而抽屉那屏根本不看筛选——四个入口全停在
   * 「看板」第一屏。定位归 `focus`，单开一个口，跟 `configDrawerSourceId` 同一条规矩：只随请求生效一次。
   */
  const [configDrawerBusinessFocus, setConfigDrawerBusinessFocus] = useState<BusinessFocus>()
  /** 三屏的屏内分区（`focus.<menu>.section`）：只作初值，跟上面两条同一个规矩。 */
  const [configDrawerSection, setConfigDrawerSection] = useState<Readonly<{ menu: ConfigDrawerMenu; section: string }>>()
  /**
   * 「来源与采集」这一屏挂载时的初值过滤器（只作初值，之后的筛选由那一屏自己管）。
   * 第二步才会由门户/看板传值；现在恒为 `undefined`，所以读者看到的仍是看板默认。
   */
  const [initialSourceFilter, setInitialSourceFilter] = useState<SourceFilter>()
  const openConfigDrawer = (input: ConfigDrawerMenu | OpenConfigDrawerRequest, filter?: SourceFilter): void => {
    const request = normalizeConfigDrawerRequest(input)
    const menu = request.menu
    setConfigDrawerSourceId(menu === 'sources' && request.focus?.menu === 'sources' ? request.focus.sourceId : undefined)
    setConfigDrawerBusinessFocus(businessFocusFromRequest(request))
    setConfigDrawerSection(drawerSectionFromRequest(request))
    setConfigDrawerMenu(menu)
    setInitialSourceFilter(filter)
    setConfigDrawerRequest((value) => value + 1)
    setActiveView('dashboard')
  }

  /**
   * 壳层的「去设置」跳转：`AppShellNavigateDetail.settingsDrawer` 带 `{ productId, menuId }`。
   *
   * 只认自己的产品，且 `menuId` 必须是登记表里的七屏之一——不认识就**什么都不做**
   * （不猜、不落默认屏：那会让读者点了 A 却停在 B）。
   */
  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<{ settingsDrawer?: { productId?: string; menuId?: string } }>).detail
      const menu = menuFromSettingsDrawer(detail?.settingsDrawer)
      if (menu === undefined) return
      openConfigDrawer(menu)
    }
    window.addEventListener('app-shell:navigate', handler)
    return () => window.removeEventListener('app-shell:navigate', handler)
    // 只订阅一次：处理器只调 setState，不读 props/state 快照。
  }, [])
  /**
   * 打开「情报」直接落在看板。
   * 用户 2026-11-06：智能体选择页先留着不删，多智能体方案未定前不改结构，只改默认落点。
   * 用户 2026-11-09：看板页头那颗「返回 Agent」整个去掉——那个说法已经不存在——**选择页仍留着，
   * 但暂时没有入口**。所以 `'portal'` 这一档现在没有任何调用点能落到；它不是死代码，等用户想好
   * 多智能体的入口怎么给，再决定是恢复一个入口还是把这一屏下线。别当成无主代码清掉。
   */
  const [activeView, setActiveView] = useState<'portal' | 'dashboard' | 'briefing'>('dashboard')
  /** 时间轴那一行点进来时要打开的那一期（不指定＝今天那一期）。 */
  const [briefingInitialEdition, setBriefingInitialEdition] = useState<Readonly<{ editionDate: string; periodId: string }> | undefined>(undefined)
  const sampleAvailable = sample.state.scenarioCount > 0
    && sample.state.unavailableReason !== 'no-scenario'
  const openCryptoPrimary = (): void => {
    setActiveView('dashboard')
  }
  /** 门户/看板「配置来源」：**新抽屉**，预设看板筛选（旧看板抽屉入口一并收口）。 */
  const openCryptoSources = (): void => {
    openConfigDrawer(sourcesDataRequestFor())
  }
  const toggleSample = async (): Promise<void> => {
    if (sample.state.active) {
      try {
        await sample.exit()
      } catch {
        // 退出失败保持示例；开关仍为 on。
      }
      return
    }
    try {
      await sample.enter()
    } catch {
      // 进入失败保持真实模式；开关仍为 off。
    }
  }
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
    <div className="mi-sample-surface">
      {sample.state.active ? <SampleWatermark text={sampleText.watermark} /> : null}
      {/*
        「今日简报已生成」在页面顶部。示例模式回放历史数据、简报不可用；简报页自己就显示生成状态，
        两处都不挂这条提示。
      */}
      {!sample.state.active && activeView === 'dashboard' ? (
        <DailyBriefingGeneratedBanner locale={language} text={text.dailyBriefingGeneratedBanner} failure={text.dashboard.dailyBriefing.failureSentences} />
      ) : null}
      {/* 示例模式横幅只属于看板：门户是入口页，不该挂一条状态条。 */}
      {sample.state.active && activeView === 'dashboard' ? (
        <SampleModeBanner
          busy={sample.busy}
          onConnect={() => { void sample.exit().then(() => openConfigDrawer(sourcesDataRequestFor())) }}
          onExit={() => { void sample.exit() }}
          scenarioNow={sample.state.scenarioNow}
          text={sampleText.banner as SampleModeBannerText}
        />
      ) : null}
      {activeView === 'briefing' ? (
        <ErrorBoundary scope="intelligence-briefing">
        <DailyBriefingPage
          {...(briefingInitialEdition === undefined ? {} : { initialEdition: briefingInitialEdition })}
          locale={language}
          text={text.dashboard.dailyBriefing}
          eventTitles={text.analysisWorkspace.readableNames.eventName}
          onBack={() => setActiveView('dashboard')}
          onConfigureSources={() => openConfigDrawer(sourcesDataRequestFor())}
          onConfigureWebSearch={openWebSearchSettings}
          onOpenSettings={() => openConfigDrawer('briefing')}
        />
        </ErrorBoundary>
      ) : activeView === 'dashboard' ? (
        <ErrorBoundary scope="intelligence-dashboard">
        <MarketAnalysisDashboardLayout
          onOpenDailyBriefing={edition => { setBriefingInitialEdition(edition); setActiveView('briefing') }}
          key={sample.sessionKey}
          onOpenAnalysisSettings={() => openConfigDrawer({ menu: 'analysis' })}
          onOpenSettings={(focus) => openConfigDrawer(sourcesDataRequestFor(focus))}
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
            now={sampleNow}
            onClose={onClose}
            readMarketMonth={readMarketMonth}
            selection={selection}
          >
            {(body) => renderSelectedCalendarEventBody({
              body, selection, now: sampleNow, client: macroEconomicCalendarClient, text: text.calendar, onClose
            })}
          </SelectedCalendarEventDrawer>}
        >
        <CryptoIntelligenceDashboard
          /* 格级启停：与抽屉、设置页**同一个单例**（一份存储），页面构造一次往下传。 */
          cellEnabledIo={cellEnabledIo}
          key={sample.sessionKey}
          locale={language}
          briefingEnabled={!sample.state.active}
          onOpenBriefing={(edition) => { setBriefingInitialEdition(edition); setActiveView('briefing') }}
          client={macroEconomicCalendarClient}
          sentimentOptionsClient={intelligenceSentimentOptionsCardClient}
          fundingRateClient={intelligenceFundingRateHistoryClient}
          openInterestClient={intelligenceOpenInterestClient}
          divergenceClient={marketDivergenceClient}
          capitalConditionsClient={intelligenceCapitalConditionsClient}
          leadReadingsClient={leadReadingsClient}
          collectCapitalConditionsSources={() => collectCapitalConditionsSources(async (sourceId) => { await intelligenceSourcesClient.runNow(sourceId) })}
          crossAssetClient={crossAssetClient}
          macroMarketClient={macroMarketClient}
          macroRatesClient={macroRatesClient}
          dashboardFeedStatusClient={dashboardFeedStatusClient}
          now={sampleNow}
          onConfigureSources={() => openConfigDrawer(sourcesDataRequestFor())}
          onManageSource={(focus) => openConfigDrawer(sourcesDataRequestFor(focus))}
          initialSettingsMenu={configDrawerMenu}
          {...(configDrawerSourceId === undefined ? {} : { initialSourceId: configDrawerSourceId })}
          {...(configDrawerBusinessFocus === undefined ? {} : { initialBusinessPosition: configDrawerBusinessFocus })}
          {...(configDrawerSection === undefined ? {} : { initialDrawerSection: configDrawerSection })}
          initialSourceFilter={initialSourceFilter}
          openSettingsRequest={configDrawerRequest}
          /* 「采集与数据」里点源名/红行：切到「数据源」屏，定位到那个源（滚动/描边/焦点归详情）。 */
          /* 舆情卡右边的入口卡 → 抽屉「内容处理」屏（菜单 7 项不变，同一条 openConfigDrawer 路）。 */
          onOpenProcessingSettings={() => openConfigDrawer({ menu: 'processing' })}
          openIndicatorDrawerRequest={calendarDrawerRequest}
          /* 时钟卡上面的「近 30 天仓位变化期」走这一份月读：**必须在这里交给它**，
             少这一行，卡里那条读口就是 undefined，环上的小方点与 ⓘ 清单永远为空
             （2026-11-30 真机就是这样：库里有 12-18 的结构日，环上一个点都没有）。 */
          readCalendarMonth={readMarketMonth}
          text={text.dashboard}
        />
        </MarketAnalysisDashboardLayout>
        </ErrorBoundary>
      ) : (
        <ErrorBoundary scope="intelligence-portal">
        <AgentPortal
          activation={activation}
          agents={marketIntelligenceAgents}
          onOpenSources={openCryptoSources}
          onPrimary={openCryptoPrimary}
          onRetryActivation={retryActivation}
          onToggleSample={() => { void toggleSample() }}
          sample={{ active: sample.state.active, available: sampleAvailable, busy: sample.busy }}
          sourceCounts={sourceCounts}
          text={text}
        />
        </ErrorBoundary>
      )}
    </div>
  )
}
