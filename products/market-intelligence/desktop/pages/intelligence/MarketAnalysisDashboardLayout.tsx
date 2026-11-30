import { Button } from 'antd'

import type { MarketCalendarMonthRead } from './readMarketCalendarMonth'
import { cloneElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { MarketAnalysisReadableLocale } from '../../../contracts/marketAnalysisReadableText'
import type { productText } from '../../shared/i18n/productText'
import type { AnalysisWorkspaceBinding } from '../../../contracts/analysisWorkspaceContracts'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { MarketAnalysisAgentWorkspace } from './MarketAnalysisAgentWorkspace'
import { MarketCalendarCard } from './MarketCalendarCard'
import { useCalendarCardData, type CalendarCardReactionReader } from './useCalendarCardData'
import { AnalysisDetailDrawer } from './AnalysisDetailDrawer'
import { findOpenTimelineEntry } from './analysisTimelineEntryLookup'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { AnalysisTimelineDrawer } from './AnalysisTimelineDrawer'
import { MarketAnalysisSettingsDialog } from './MarketAnalysisSettingsDialog'
import { LatestAnalysisConclusionCard } from './LatestAnalysisConclusionCard'
import { AnalysisDrawerTimeline } from './AnalysisDrawerTimeline'
import { AnalysisDashboardConclusionCard } from './AnalysisDashboardConclusionCard'
import type { AnalysisSelectionState } from './useMarketAnalysisTimeline'
import { useMarketAnalysisTimeline } from './useMarketAnalysisTimeline'
import { useSampleNow } from './SampleModeProvider'
import { ANALYSIS_DRAWER_DRAG, drawerWidthFor } from './analysisDrawerDrag'
import { useAnalysisDrawerDrag } from './useAnalysisDrawerDrag'
import { useAnalysisDrawerWheel } from './useAnalysisDrawerWheel'
import { AnalysisDrawerSurface } from './AnalysisDrawerSurface'
import { sideLayersCoverDrawer, useSideLayerOrder } from './sideLayerOrder'
import { detailTriggerNow } from './analysisDetailTrigger'
import type { CrossAssetEventLine } from '../../features/industry/cross-asset/crossAssetEventLines'
import { chartEventSelection, openEventDetailThenRecord, type SelectedCalendarEvent } from './selectedCalendarEvent'
import './marketAnalysisWorkspace.css'

/**
 * 单栏阈值：与 `marketAnalysisWorkspace.css` 里那条容器查询（`@container mi-analysis-dashboard
 * (max-width: 1303px)`）**同值**。容器就是布局根自己（`container: mi-analysis-dashboard`），
 * 所以这里量根元素的 inline-size 就等于量那条查询的量；用例盯着两边一致。
 */
export const MARKET_ANALYSIS_COMPACT_MAX_WIDTH = 1303

/**
 * 左抽屉（AI 分析与舆情）的形态：**一处配置，翻边只改这里**。
 *
 * 用户 2026-11-24 的触发方式还在改（「往左滚 / 按住往左拖」「从右边往左边弹」），落边随时可能翻。
 * 所以「靠哪一边」只在这一个字段里写死，样式按 `data-edge` 挂左/右两套；翻边改这一处，
 * 抽屉宽度与 900 的并排阈值同理——不在样式里散落。
 */
export const MARKET_ANALYSIS_DRAWER = {
  edge: 'right' as 'left' | 'right',
  /** 并排档的**最小**宽：实际是 `max(50%, 420px)`（用户真机：固定 340 太窄）。 */
  width: 420,
  /** ≥ 这个容器宽：并排（抽屉**覆盖**右半，看板不重排）；更窄：整幅遮盖（等于切视图）。 */
  sideMinWidth: 900
} as const

export type MarketAnalysisDrawerTier = 'side' | 'full'

export type MarketAnalysisDashboardInjection = Readonly<{
  conclusionSlot?: (node: HTMLDivElement | null) => void
  /**
   * 「接下来要看的」那一块：**同一个元素**，由这里用自己那份 `cardData` 构造，
   * 交给 dashboard 再传进抽屉——抽屉右列顶部渲染它，事件列表在它下面。
   * 不复制写法、也不让抽屉再读一遍日历。
   */
  calendarBlock?: ReactNode
  /**
   * The runs bar, rendered by the dashboard as the footer of its scroll column: it belongs under
   * the readers' cards, not floating over them. Handed down as a node because its data (the
   * timeline) lives here while its place in the layout belongs to the dashboard.
   */
  /**
   * The rail slot the page portals its policy card into: the card reads the page's state but lives
   * at the top of the rail, next to the calendar the same numbers are about.
   */
  policySlot?: HTMLDivElement | null
  /** The calendar's event-title vocabulary, read once by the page entry and rendered by the panel. */
  calendarEventTitles?: Record<string, string>
  /** The 0xRouter month's events, read once here because the page owns the locale and the client. */
  readCalendarMonth?: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
  /** A chart event line the reader picked: the page opens its detail and records it. */
  onSelectChartEvent?: (line: CrossAssetEventLine, month: string) => void
  /**
   * 看板自己那一层开了模态抽屉没有（设置 / 关键指标 / 政策详情）。
   *
   * 这几层由看板自己开，布局看不见它们——而圆钮 z=1100 压在那几层（1000）上面，就是「第二层入口」。
   * 所以由**开抽屉的人**把状态报上来，布局再并进 `suppressed`；不在布局里猜 DOM 里有没有 `.ant-drawer`。
   */
  onModalLayerChange?: (open: boolean) => void
}>

/**
 * Owns the market analysis workspace surface.
 *
 * The timeline data lives here so the latest-conclusion card, the timeline list
 * and the node detail drawer share one fetch and one selection. The card sits at
 * the top of the main dashboard; the drawer is rendered in the dashboard pane so
 * it can slide over the dashboard without covering the Agent column.
 *
 * The card is not a sibling of the dashboard header: it is portalled into the
 * named mount point the dashboard renders under its macro release strip, so the
 * dashboard keeps owning its own layout and knows nothing about timeline state.
 *
 * Timeline copy and workspace copy stay separate on purpose: both registries
 * define keys such as `empty`, `loading` and `title`, and merging them would let
 * one surface silently display the other surface's text.
 */
export function MarketAnalysisDashboardLayout({ children, text, locale, onOpenSettings, onOpenAnalysisSettings, onOpenCalendar = () => undefined, calendarEventTitles, readCalendarMonth, renderEventDetailDrawer, readCalendarReaction }: { children: ReactNode; text: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']; locale?: MarketAnalysisReadableLocale; onOpenCalendar?: (month: string, eventKey?: string) => void; onOpenAnalysisSettings?: () => void
  /** 舆情那颗设置入口：打开配置抽屉、落在「采集与数据」的**舆情组**（未传时舆情仍用本地弹框）。 */
  onOpenSettings?: (focus: Readonly<{ business: 'sentiment' }>) => void
  /**
   * The calendar's own title vocabulary, read from the product registry by the page entry.
   *
   * It is handed down rather than copied because the calendar already owns one list of event names,
   * and a second copy is how two surfaces start naming the same release differently. The cross-asset
   * panel takes it as an optional extra and falls back to the key, so a page without it draws the
   * lines unnamed instead of inventing names.
   */
  calendarEventTitles?: Record<string, string>
  /**
   * The 0xRouter month reader, built by the page entry (which owns the locale and the client) and
   * narrowed to the month's events.
   *
   * Injected rather than imported so neither this layout nor the cross-asset feature learns the
   * provider route's paging or its language: the chart's event lines read both calendars through it.
   * The event drawer takes the same reader's full answer, sources included, from the page directly.
   */
  readCalendarMonth?: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
  /**
   * The page's own event-detail surface, injected rather than imported: the cross-asset feature must
   * never learn the calendar's text contract, and the page is the one layer that may know both.
   */
  renderEventDetailDrawer?: (selection: SelectedCalendarEvent, onClose: () => void) => ReactNode
  /**
   * 「±30 分」反应的读取器，由页面注入（它才拥有跨资产那条查询与它的客户端）。不注入就没有那一行。
   */
  readCalendarReaction?: CalendarCardReactionReader }): React.ReactElement {
  // 会话入口（圆钮）挂在**布局根**上，不进 agent 栏：窄档那一栏是隐藏的，挂在里面等于没有入口
  // （用户 2026-11-24 的「看板里看不见那颗钮」就是这个）。agent 栏把面板 portal 到这里。
  const [floatingHost, setFloatingHost] = useState<HTMLDivElement | null>(null)
  // 窄档判定跟 CSS 容器查询同一把尺子：布局根就是这个容器，量它自己的 inline-size。
  const [layoutNode, setLayoutNode] = useState<HTMLDivElement | null>(null)
  const [layoutWidth, setLayoutWidth] = useState(0)
  // 首帧就量一次：ResizeObserver 是异步的，等它回调时已经按宽档画过一帧（圆钮的坐标那一刻是浮窗那套），
  // 窄屏上会闪一下再跳回右下。布局阶段同步量，绘制前就落定。
  useLayoutEffect(() => {
    if (layoutNode === null) return
    setLayoutWidth(layoutNode.getBoundingClientRect().width)
  }, [layoutNode])
  useEffect(() => {
    if (layoutNode === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      setLayoutWidth(entries[0]?.contentRect.width ?? 0)
    })
    observer.observe(layoutNode)
    return () => observer.disconnect()
  }, [layoutNode])
  const compact = layoutWidth > 0 && layoutWidth <= MARKET_ANALYSIS_COMPACT_MAX_WIDTH
  /** 并排档（覆盖右半、看板不重排、仍可读）还是整幅档（遮盖，等于切视图）。 */
  const drawerTier: MarketAnalysisDrawerTier = layoutWidth >= MARKET_ANALYSIS_DRAWER.sideMinWidth ? 'side' : 'full'
  // 视图切换的键：与界面原来的「市场看板 / 数字货币解读 Agent」逐字一致，只是不再从已解析的句子回填。
  const resolveWorkspaceText = useProductTextKey()
  const [binding, setBinding] = useState<AnalysisWorkspaceBinding>()
  const [selectionState, setSelectionState] = useState<AnalysisSelectionState>('none')
  const [openEntryId, setOpenEntryId] = useState<string>()
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [analysisSettingsOpen, setAnalysisSettingsOpen] = useState(false)
  // 底部聊天框（只有对话 + 输入 + 一条「选中事件」）开着没有。
  const [chatSheetOpen, setChatSheetOpen] = useState(false)
  // 左抽屉（最新 AI 结论 + 重点舆情）开着没有。两个面互斥：开一个关另一个。
  const [analysisDrawerOpen, setAnalysisDrawerOpen] = useState(false)
  /** 看板自己那一层有没有模态抽屉开着（它开它自己知道，布局不猜 DOM）。 */
  const [dashboardModalOpen, setDashboardModalOpen] = useState(false)
  /** 图表事件详情：页面自己画的那一层（不在这里画，但它是压在抽屉之上的一层，手势要让路）。 */
  const [eventDetail, setEventDetail] = useState<SelectedCalendarEvent>()
  // 舆情块由 workspace 构造（它拥有选中舆情那份状态），portal 进抽屉里的挂点——不是复制一份。
  const [newsHost, setNewsHost] = useState<HTMLDivElement | null>(null)
  const grip = useRef<HTMLButtonElement>(null)
  const drawerClose = useRef<HTMLButtonElement>(null)
  const layerOrder = useSideLayerOrder()  // 两个自绘层谁在上：只有一条规则——后开在上（`sideLayerOrder.ts`）
  const [returnGripFocus, setReturnGripFocus] = useState(false)
  const closeAnalysisDrawer = useCallback(() => { setAnalysisDrawerOpen(false); setReturnGripFocus(true) }, [])
  // 开也走一处：除了开合，还要记一次「后开」（拖动、两指横滑、把手点开都从这里过）。
  const openDrawer = useCallback((open: boolean) => { if (open) layerOrder.agentOpened(); setAnalysisDrawerOpen(open) }, [layerOrder.agentOpened])
  // 抽屉上面还压着别的层（时间线 / 详情 / 设置 / 看图）时 Esc 归它：一层只关一层；用 ref 是因为那几层在这只 effect 之后才声明。
  const layerAbove = useRef(false)
  // Esc 关抽屉。焦点在抽屉里，Esc 是键盘的退出路（并排档也能点遮罩，但遮罩不是键盘）。
  useEffect(() => {
    if (!analysisDrawerOpen) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !layerAbove.current) closeAnalysisDrawer() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [analysisDrawerOpen, closeAnalysisDrawer])
  /**
   * 整幅档＝切到这一屏：左侧 52px 图标栏在布局根**外面**（外壳 grid 第一列），既盖不到、
   * 也不吃 `__panes` 上的 `inert`。这是本组件唯一一处伸进外壳的 DOM（侧栏不归产品渲染，
   * 没有可注入的挂点），只认 `.global-sidebar` 一个类名；并排档不关（看板与导航都要能用）。
   */
  useEffect(() => {
    const modal = chatSheetOpen || (analysisDrawerOpen && drawerTier === 'full')
    if (!compact || !modal) return
    const rail = document.querySelector<HTMLElement>('.global-sidebar')
    if (rail === null) return
    rail.setAttribute('inert', '')
    return () => { rail.removeAttribute('inert') }
  }, [compact, analysisDrawerOpen, drawerTier, chatSheetOpen])
  // 打开：焦点落到抽屉的关闭键（对比聊天框，打开就聚焦关闭），别留在被盖住的把手上。
  useEffect(() => {
    if (!analysisDrawerOpen) return
    drawerClose.current?.focus()
  }, [analysisDrawerOpen])
  // 关掉后焦点回把手：把手关着时在 DOM 里，Tab 回来就落得上。
  useEffect(() => {
    if (analysisDrawerOpen || !returnGripFocus) return
    grip.current?.focus()
    setReturnGripFocus(false)
  }, [analysisDrawerOpen, returnGripFocus])
  // 抽屉那两套手势（右缘拖、两指横滑）：自绘层按**槽位**让路，窗口级模态单列一处——不是同一个问题，见 `sideLayerOrder.ts`。
  const windowModalOpen = chatSheetOpen || timelineOpen || analysisSettingsOpen || eventDetail !== undefined
  const drawerCovered = sideLayersCoverDrawer({ agentSlot: layerOrder.agentSlot, aboveLayerOpen: openEntryId !== undefined, windowModalOpen })
  /** 抽屉宽：与样式里那条 `width` 同源（908 → 454，吸附线 151.33）；右缘 0–24px 起拖、左移 ≥ 4px 跟手
   *  （判据在 `analysisDrawerDrag.ts`），胶囊 `position: fixed`，命中矩形按视口算。 */
  const drawerWidth = drawerWidthFor({ tier: drawerTier, stageWidth: layoutNode?.getBoundingClientRect().width ?? 0 })
  const drawerDrag = useAnalysisDrawerDrag({
    edge: MARKET_ANALYSIS_DRAWER.edge,
    enabled: compact,
    // 并排档按 max(50%, 420) 算跟手与吸附线（908 的布局根 → 454，吸附线 151.33）；
    // 整幅档是页宽（748 → 250）。与样式里那条 `width` 同源。
    width: drawerWidth,
    open: analysisDrawerOpen,
    // 另有一层压在上面（聊天框 / 详情 / 时间线 / 设置 / 事件详情）时右缘拖也不动：那一下不归抽屉。
    blocked: drawerCovered,
    stage: () => layoutNode?.getBoundingClientRect(),
    // 窄档底部胶囊（外径 40、距底 12、水平居中）：起拖条要刨掉它那块。
    // 两个数只在 `ANALYSIS_DRAWER_DRAG` 写一份，CSS 那条 `inset: -8px` 与它同源（用例守着）。
    button: () => ({
      left: window.innerWidth / 2 - ANALYSIS_DRAWER_DRAG.capsuleHitSize / 2,
      right: window.innerWidth / 2 + ANALYSIS_DRAWER_DRAG.capsuleHitSize / 2,
      top: window.innerHeight - ANALYSIS_DRAWER_DRAG.capsuleInset - ANALYSIS_DRAWER_DRAG.capsuleHitSize,
      bottom: window.innerHeight - ANALYSIS_DRAWER_DRAG.capsuleInset
    }),
    onOpenChange: openDrawer
  })
  const drawerDragging = drawerDrag.state === 'dragging'
  const drawerSettling = drawerDrag.state === 'settling'
  // 触摸板两指横向滑：往左滑弹出右侧抽屉，开着时反向滑收起（判据在 `wheelGesture`）。
  useAnalysisDrawerWheel({
    enabled: compact,
    open: analysisDrawerOpen,
    blocked: drawerCovered,
    dragging: drawerDragging,
    root: () => layoutNode ?? undefined,
    onOpenChange: openDrawer
  })
  const [conclusionHost, setConclusionHost] = useState<HTMLDivElement | null>(null)
  const [policyHost, setPolicyHost] = useState<HTMLDivElement | null>(null)
  // Frozen at mount: a new instant per render would re-query the calendar on every render.
  // One selection at a time, shared by the timeline entries and the calendar card, so the floating
  // agent is never apart from what the reader is looking at.
  const [selectedContext, setSelectedContext] = useState<{ key: string; label: string; eventKey: string; month: string }>()
  const sampleNow = useSampleNow()
  const [cardAsOf] = useState(() => sampleNow().toISOString())
  const cardData = useCalendarCardData({ asOf: cardAsOf, locale: locale === 'en-US' ? 'en' : 'zh', ...(readCalendarReaction ? { readReaction: readCalendarReaction } : {}) })
  const timeline = useMarketAnalysisTimeline({
    text: {
      loading: text.analysisTimeline.loading,
      unavailable: text.analysisTimeline.unavailable,
      attemptFailed: text.analysisTimeline.attemptFailed,
      failureReasons: text.analysisTimeline.failureReasons,
      initialAnalysisFailed: text.analysisTimeline.initialAnalysisFailed
    },
    onSelect: setBinding,
    onSelectionStateChange: setSelectionState
  })
  const timelineText = text.analysisTimeline
  const workspaceText = text.analysisWorkspace
  // The detail surfaces read the direction vocabulary and the readable identifier names from
  // the workspace registry, so timeline copy and workspace copy are combined only here.
  // The structured change list follows the reader's locale; the conclusion prose is named from
  // its own Chinese vocabulary (see `analysisConclusionVocabulary.ts`).
  const detailText = { ...timelineText, ...workspaceText, ...(locale ? { readableLocale: locale } : {}) }
  const openEntry = findOpenTimelineEntry(timeline.state.entries, timeline.failedRuns.entries, openEntryId)
  // 打开详情的那颗元素：关掉后焦点回它（只能在点开这一刻取，判据在 `detailTriggerNow`；两个入口都从这里过）。
  const detailTrigger = useRef<HTMLElement | null>(null)
  const setOpenEntry = (entry: MarketAnalysisTimelineEntry | undefined) => { if (entry) { detailTrigger.current = detailTriggerNow(); layerOrder.detailOpened() } setOpenEntryId(entry?.id) }
  // 后打开的在上面：任一层开着，Esc 就归它，不再顺手把下面的抽屉也关了。
  // 详情只在它真的在上面时才算「上面那层」：抽屉后开时它让到了下槽，Esc 就归抽屉（否则谁都关不掉）。
  layerAbove.current = timelineOpen || analysisSettingsOpen || eventDetail !== undefined
    || (openEntry !== undefined && layerOrder.detailSlot === 'above')
  // The dashboard renders this ref as a named mount point directly under the
  // macro release strip; the card is portalled into it so the dashboard stays
  // free of timeline state while the card reads as part of the dashboard.
  const conclusionSlot = useCallback((node: HTMLDivElement | null) => setConclusionHost(node), [])
  const policySlot = useCallback((node: HTMLDivElement | null) => setPolicyHost(node), [])
  /**
   * A chart line the reader picked.
   *
   * It is the same "current context" the calendar card writes, so the Agent is bound to the event
   * whichever entry selected it. The drawer opens first and unconditionally — the click means "show
   * me what that was" — while recording is additive and must never stand in the way of that.
   */
  const selectChartEvent = (line: CrossAssetEventLine, month: string): void => {
    const selection = chartEventSelection(line, month)
    if (!selection) return
    // One active context: a chart event is the last selection, so it clears the timeline node
    // (and cancels any in-flight node detail read) before recording itself.
    timeline.clearSelection()
    setOpenEntry(undefined)
    openEventDetailThenRecord(selection, setEventDetail, recorded => setSelectedContext({
      key: `calendar-event:${recorded.eventKey}`, label: recorded.label, eventKey: recorded.eventKey, month: recorded.month
    }))
  }

  const calendarCardNode = <MarketCalendarCard
          projection={cardData.projection}
          state={cardData.state}
          sourcesState={cardData.sourcesState}
          calendarExtras={cardData.calendarExtras}
          stale={cardData.stale}
          text={{
            ...text.calendarCard,
            // The card carries its own short category labels: the calendar page's longer ones do
            // not fit the 84px rail and were clipped at the card edge in English.
            categories: text.calendarCard.categories,
            assets: text.dashboard.crossAsset.assets,
            // Calendar chrome names fields in the reader's language; only published conclusion prose
            // stays in the model's output language.
            readableNames: text.analysisWorkspace.readableNames
          }}
          onOpenCalendar={(month) => onOpenCalendar(month)}
          onOpenEventInCalendar={(eventKey, month) => onOpenCalendar(month, eventKey)}
          onSelectEvent={(eventKey, label, month) => {
            // Last selection wins: a calendar row clears the timeline node and cancels any
            // in-flight node detail read, so the panel and the next message carry one context.
            timeline.clearSelection()
            setOpenEntry(undefined)
            // A row click asks "what was that print": open the same left, unmasked drawer the chart
            // line opens. Recording the Agent context is additive and must not replace the detail.
            openEventDetailThenRecord({ eventKey, label, month }, setEventDetail, recorded => setSelectedContext({
              key: `calendar-event:${recorded.eventKey}`, label: recorded.label, eventKey: recorded.eventKey, month: recorded.month
            }))
          }}
          selectedEventKey={selectedContext?.key.startsWith('calendar-event:') ? selectedContext.key.slice('calendar-event:'.length) : undefined}
          onRefresh={cardData.reload}
        />

  /** 窄档抽屉上半屏：内嵌的 AI 时间轴（块在 `AnalysisDrawerTimeline`，这里只接线）。 */
  const embeddedTimelineNode = <AnalysisDrawerTimeline
    onOpenDetail={entry => { setOpenEntry(entry); timeline.ensureDetail(entry) }}
    onOpenSettings={onOpenAnalysisSettings ?? (() => setAnalysisSettingsOpen(true))}
    timeline={timeline}
    timelineText={timelineText}
  />

  /** 「最新 AI 结论」那张卡：块在 `AnalysisDashboardConclusionCard`，这里只接线。 */
  const conclusionCardNode = <AnalysisDashboardConclusionCard
    detailText={detailText}
    onOpenAnalysisSettings={onOpenAnalysisSettings ?? (() => setAnalysisSettingsOpen(true))}
    onOpenDetail={entry => { setOpenEntry(entry); timeline.ensureDetail(entry) }}
    onOpenTimeline={() => setTimelineOpen(true)}
    resolveWorkspaceText={resolveWorkspaceText}
    timeline={timeline}
    timelineText={timelineText}
    workspaceText={workspaceText}
  />

  // 另有模态层开着时圆钮不渲染：它的 z（1100）比那些层（1000/1150/1200）高，压上去就是第二层入口。
  // 并排档仍渲染（用户 2026-11-24：跟右半的抽屉不重叠，点它 = 问一句），只是被遮罩压着、宿主 inert；
  // 整幅档（盖住整幅）才不渲染。`dashboardModalOpen` 是看板报上来的（设置 / 关键指标 / 政策详情）。
  const agentSuppressed = timelineOpen || analysisSettingsOpen || openEntry !== undefined || eventDetail !== undefined
    || (compact && analysisDrawerOpen && drawerTier === 'full') || dashboardModalOpen
  return <div
    className="mi-analysis-dashboard-layout"
    data-compact={compact || undefined}
    data-detail-layer={layerOrder.detailSlot}
    onPointerDown={drawerDrag.onPointerDown}
    ref={setLayoutNode}
    /* 拖动期间：禁止选中文字、`touch-action: pan-y`（纵向仍可滚，横向归抽屉），
       也不让图的框选/双击吃到这一下。松手即撤，别把整页的手势都改掉。 */
    style={drawerDragging ? { userSelect: 'none', touchAction: 'pan-y' } : undefined}>
    {/* 遮蔽整层用 `inert`：Tab 走不进去、点不动（遮罩只管指针与视觉，那是另一件事）；两档都是模态。 */}
    <div className="mi-analysis-dashboard-layout__panes"
      data-drawer={compact && analysisDrawerOpen ? drawerTier : undefined}
      data-edge={MARKET_ANALYSIS_DRAWER.edge}
      inert={compact && (chatSheetOpen || (analysisDrawerOpen && layerOrder.agentSlot === 'above'))}>
      <div className="mi-analysis-dashboard-layout__dashboard">
        {conclusionHost && !compact ? createPortal(conclusionCardNode, conclusionHost) : null}
        {/* The dashboard owns its layout; it renders the mount point and this
            layout only supplies the ref, so `children` gets the injected prop. The calendar's
            event-title vocabulary and the chart's click travel the same way: the page reads the
            list once, the panel renders it and hands the picked line back up. */}
        {cloneElement(children as React.ReactElement<MarketAnalysisDashboardInjection>, {
          calendarBlock: calendarCardNode,
          conclusionSlot,
          policySlot: policyHost,
          onSelectChartEvent: selectChartEvent,
          onModalLayerChange: setDashboardModalOpen,
          ...(calendarEventTitles ? { calendarEventTitles } : {}),
          ...(readCalendarMonth ? { readCalendarMonth } : {})
        })}
        {onOpenAnalysisSettings === undefined
          ? <MarketAnalysisSettingsDialog
            onClose={() => setAnalysisSettingsOpen(false)}
            open={analysisSettingsOpen}
            text={text.analysisTimeline}
          />
          : null}
        <AnalysisTimelineDrawer
          onOpenSettings={onOpenAnalysisSettings ?? (() => setAnalysisSettingsOpen(true))}
          onClose={() => setTimelineOpen(false)}
          onOpenChange={setOpenEntry}
          open={timelineOpen}
          openEntry={openEntry}
          text={text.analysisTimeline}
          timeline={timeline}
        />
        {/* The reader's event detail, drawn by the page over this same pane: left and unmasked, so
            the chart it came from stays visible underneath. */}
        {eventDetail && renderEventDetailDrawer ? renderEventDetailDrawer(eventDetail, () => setEventDetail(undefined)) : null}
      </div>
<MarketAnalysisAgentWorkspace
        {...(onOpenSettings === undefined ? {} : { onOpenSettings })}
        language={locale ?? 'zh-CN'}
        floatingText={{ open: text.calendarCard.expandAgent, close: text.calendarCard.closeAgent, title: text.calendarCard.agentTitle, clear: text.calendarCard.clearConversation }}
        floatingHost={floatingHost}
        compact={compact}
        suppressed={agentSuppressed}
        newsHost={compact ? newsHost : undefined}
        {...(compact ? { sheetOpen: chatSheetOpen } : {})}
        onSheetOpenChange={open => {
          setChatSheetOpen(open)
          // 两个面互斥：开聊天就关左抽屉（不卸载——草稿与舆情滚动位置都留着）。
          if (open) setAnalysisDrawerOpen(false)
        }}
        railHeader={<div ref={policySlot} data-dashboard-policy-slot />}
        text={text}
        timeline={timeline}
        selectionState={selectionState}
        binding={binding}
        onBindingChange={next => {
          setBinding(next)
          // A timeline node and a calendar row are the same "current context": picking one clears
          // the other, which is what keeps the panel from showing two selections at once. The chart's
          // event drawer is closed for the same reason — a node is now the thing being read.
          if (next) { setSelectedContext(undefined); setEventDetail(undefined) }
        }}
        selectedContextLabel={selectedContext?.label}
        selectedEventKey={selectedContext?.eventKey}
        selectedEventMonth={selectedContext?.month}
        onClearSelectedContext={() => {
          setSelectedContext(undefined)
          setEventDetail(undefined)
          setOpenEntry(undefined)
          timeline.clearSelection()
        }}
        openEntry={openEntry}
        onOpenChange={setOpenEntry}
        timelineText={timelineText}
      />
    </div>
    {/* 分析详情：挂在**布局根**上，和 `__panes` 做兄弟——不能放进看板里。
        抽屉一开，`__panes` 整层 `inert`；放进里面的层 z 再高也点不动（2026-11-27 真机）。
        槽位随层走：`data-detail-layer` 挂在这个公共根上，样式表按它给槽。 */}
    <AnalysisDetailDrawer
      text={detailText} workspaceText={workspaceText} timeline={timeline} openEntry={openEntry}
      returnFocusTo={detailTrigger.current} onOpenChange={setOpenEntry}
      escYields={layerOrder.detailSlot === 'below' && analysisDrawerOpen}
    />
    {/* 窄档的两个面（用户 2026-11-24 拍板 v3）：右抽屉＝最新 AI 结论 + 重点舆情；底部聊天框（在
        `__agent-control` 里）＝对话 + 输入 + 一条「选中事件」。互斥；靠哪一边只认 `MARKET_ANALYSIS_DRAWER.edge`。 */}
    {compact
      ? <AnalysisDrawerSurface
        chatSheetOpen={chatSheetOpen}
        closeRef={drawerClose}
        dragging={drawerDragging}
        edge={MARKET_ANALYSIS_DRAWER.edge}
        gripRef={grip}
        layerSlot={layerOrder.agentSlot}
        newsHostRef={setNewsHost}
        offset={drawerDrag.offset}
        onClose={closeAnalysisDrawer}
        onOpen={() => { setChatSheetOpen(false); openDrawer(true) }}
        /* 「完整列表」挂在标题行右端（用户 2026-12-01：不要它自己单独占一行）。 */
        headerActions={<Button onClick={() => setTimelineOpen(true)} size="small" type="text">{text.analysisDrawer.fullList}</Button>}
        open={analysisDrawerOpen}
        resolveText={resolveWorkspaceText}
        settling={drawerSettling}
        text={{
          openAnalysisDrawer: text.analysisWorkspace.openAnalysisDrawer,
          analysisDrawerTitle: text.analysisWorkspace.analysisDrawerTitle
        }}
        tier={drawerTier}
        width={drawerWidth}>
        {embeddedTimelineNode}
      </AnalysisDrawerSurface>
      : null}
    {/* 会话入口的落点：整页常驻，窄档也在；抽屉开着时整块 `inert`——胶囊在遮罩之下，看得见点不到。 */}
    <div className="mi-analysis-dashboard-layout__agent-control" data-agent-control-host inert={compact && analysisDrawerOpen} ref={setFloatingHost} />
  </div>
}
