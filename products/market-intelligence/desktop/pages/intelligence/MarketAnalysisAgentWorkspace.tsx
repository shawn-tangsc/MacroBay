import { derivativesText } from '@capabilities/derivatives/ui'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { Button } from 'antd'
import { Bot } from 'lucide-react'
import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'
import {
  AiInterpretationSection as PlatformAiInterpretationSection,
  type AiInterpretationSectionCopy,
  type AiInterpretationSectionViewProps
} from '@platform/ui/components/ai-interpretation'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { productText } from '../../shared/i18n/productText'
import type { AnalysisWorkspaceBinding } from '../../../contracts/analysisWorkspaceContracts'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import type { AnalysisSelectionState, UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'
import { openDshAgentDrawer } from '../../shared/navigation/productShellNavigation'
import { useMarketAnalysisTimeline } from './useMarketAnalysisTimeline'
import { NewsSentimentFeature, NewsSentimentUiProvider, newsInterpretationClient, newsSentimentClient, readInterpretationSummary, requestNewsInterpretation, type NewsSentimentUiRuntime, usableTranslatedTitle } from '@capabilities/intelligence/ui'
import { newsInterpretationResultCopy } from '@capabilities/intelligence/browser'
import type { MarketAnalysisTimelineText } from './MarketAnalysisTimeline'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { analysisWorkspacePolicy } from '../../../contracts/analysisWorkspaceContracts'
import { MARKET_ANALYSIS_IPC_METHODS } from '../../../contracts/marketAnalysisIpcContracts'
import type { MacroCalendarEventContextResult } from '@capabilities/event-watch'
import { formatCalendarEventFactContext } from '@capabilities/event-watch/ui'

/**
 * 「AI 解读」槽位的产品文案适配：平台件只认已按语言解析好的 `copy`，这里从当前语言
 * 产品文案表取 `mi.aiInterpretation` 注入；平台组件本身不 import 产品词表。
 */
export function ProductAiInterpretationSection(props: AiInterpretationSectionViewProps): React.ReactElement | null {
  const language = useShellLanguage()
  const copy: AiInterpretationSectionCopy = productText[language].mi.aiInterpretation
  return <PlatformAiInterpretationSection {...props} copy={copy} />
}

type Props = {
  text: typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']
  /** Owned by the dashboard layout so the card, list and drawer share one source. */
  timeline?: UseMarketAnalysisTimelineResult
  selectionState?: AnalysisSelectionState
  binding?: AnalysisWorkspaceBinding
  onBindingChange?: (binding: AnalysisWorkspaceBinding | undefined) => void
  openEntry?: MarketAnalysisTimelineEntry
  onOpenChange?: (entry: MarketAnalysisTimelineEntry | undefined) => void
  timelineText?: MarketAnalysisTimelineText
  language?: 'zh-CN' | 'en-US'
  /** The calendar card that takes the conversation's place in the column. */
  card?: ReactNode
  /** Rendered above the card: the dashboard's policy reading, portalled in by the page. */
  railHeader?: ReactNode
  /** 宽档右栏的殿（十二生肖殿）：由布局交进来，挂在栏头之下——同一份节点，不再走两次 portal。 */
  hall?: ReactNode
  /** The calendar event the reader selected, as the line the card itself rendered. */
  selectedContextLabel?: string
  /** Its key and month, needed to read the facts the system holds for it. */
  selectedEventKey?: string
  selectedEventMonth?: string
  onClearSelectedContext?: () => void
  /**
   * 透传给舆情 feature：打开配置抽屉并落到「采集与数据」的舆情组。
   * **必须收 focus**：feature 知道自己要的是哪一组，中间层把参数丢掉，读者就会停在第一屏。
   */
  onOpenSettings?: (focus: Readonly<{ business: 'sentiment' }>) => void
  /** 旧本地会话窗口的标题与按钮文案（窗口本身下一步退休，先留着它的形状）。 */
  floatingText: Readonly<{ open: string; close: string; title: string; clear: string }>
  /**
   * 布局根上的挂点：会话入口必须**常驻整页**。窄档里这一栏整体隐藏，挂在 aside 里面等于没有入口
   * （用户 2026-11-24 报的「看板里看不见那颗钮」）。不传时退回原地渲染，便于单挂组件。
   */
  /** 窄档：入口打开的是底部上滑抽屉，里面的东西是「重点舆情 + 对话」（原型 03 号图）。 */
  compact?: boolean
  /** 另有模态层开着：圆钮不渲染。 */
  suppressed?: boolean
  /**
   * 窄档底部抽屉的开关，报给布局根：抽屉开着时那一层要整体 `inert`（键盘也走不进去）。
   * 抽屉挂在布局根的 portal 挂点上，只有布局根能关掉看板那一层，所以状态要报上去。
   */
  onSheetOpenChange?: (open: boolean) => void
  /**
   * 左抽屉里「重点舆情」的挂点（由布局根渲染，窄档才有）。
   *
   * 舆情块从这里 portal 过去：它带着「选中舆情」那份状态住在本组件里，复制一份就会两份状态。
   * 宽档不传——舆情仍在本栏里。
   */
  newsHost?: HTMLDivElement | null
  /** 受控的聊天框开关：两个面互斥，布局根要能关它（开左抽屉就关聊天框）。 */
  sheetOpen?: boolean
}

/**
 * 抽屉关闭控件的读屏名：**键**，不是句子（平台 `IconButton` 只收键）。
 * 与浮窗面板上的关闭是同一句 `calendarCard.closeAgent`，没有第二份文案。
 */
const CLOSE_AGENT_KEY = 'pages.intelligence.portal.calendarCard.closeAgent'

/**
 * Agent column: conversation on top, timeline list underneath, with the
 * conversation/timeline divider in between. The node detail drawer is rendered
 * by the dashboard pane instead, so it can slide over the dashboard.
 *
 * When no timeline result is injected the column owns one itself, which keeps
 * the embedded workspace usable on its own.
 */
export function MarketAnalysisAgentWorkspace({ text, language = 'zh-CN', onOpenSettings, timeline: injectedTimeline, selectionState: injectedState, binding: injectedBinding, onBindingChange, card, railHeader, hall, floatingText, compact = false, suppressed = false, onSheetOpenChange, newsHost, sheetOpen, selectedContextLabel, selectedEventKey, selectedEventMonth, onClearSelectedContext }: Props): React.ReactElement {
  const t = text.analysisWorkspace
  const resolveProductText = useProductTextKey()
  const [ownBinding, setOwnBinding] = useState<AnalysisWorkspaceBinding>()
  const [ownSelectionState, setOwnSelectionState] = useState<AnalysisSelectionState>('none')
  const ownTimeline = useMarketAnalysisTimeline({
    text: { loading: text.analysisTimeline.loading, unavailable: text.analysisTimeline.unavailable, attemptFailed: text.analysisTimeline.attemptFailed, failureReasons: derivativesText[language].failureReasons, initialAnalysisFailed: text.analysisTimeline.initialAnalysisFailed },
    onSelect: setOwnBinding,
    onSelectionStateChange: setOwnSelectionState,
    // Dormant when the layout already owns the timeline; this fallback only
    // serves standalone use of the workspace.
    enabled: !injectedTimeline
  })
  const timeline = injectedTimeline ?? ownTimeline
  const selectionState = injectedState ?? ownSelectionState
  const binding = injectedBinding ?? ownBinding
  const setBinding = onBindingChange ?? setOwnBinding
  const selectionBlocked = selectionState === 'loading' || selectionState === 'unavailable'
  const container = useRef<HTMLElement>(null)
  const panes = useRef<HTMLDivElement>(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [selectedNews, setSelectedNews] = useState<{ itemId: string; title: string }>()

  useEffect(() => {
    if (selectedContextLabel) setSelectedNews(undefined)
  }, [selectedContextLabel])
  // A selected calendar event travels with the question as an identity reference, the same way a
  // bound analysis node does, so the agent knows exactly which event is being asked about.
  // The matching timeline entry supplies the readable card title; never show the raw run ids.
  const selectedAnalysisTitle = binding
    ? timeline?.state.entries.find(entry => entry.analysisRunId === binding.analysisRunId)?.safeTitle
      ?? (timeline?.state.selected?.analysisRunId === binding.analysisRunId ? timeline.state.selected.safeTitle : undefined)
    : undefined
  const calendarContext = selectedContextLabel ? {
    label: selectedContextLabel,
    reference: `[${text.calendarCard.eventContext.heading}: ${selectedContextLabel}]`,
    ...(selectedEventKey && selectedEventMonth ? { payload: { eventKey: selectedEventKey, month: selectedEventMonth } } : {}),
    // Read on demand, so the facts travel with the question rather than being fetched while idle.
    ...(selectedEventKey && selectedEventMonth ? { facts: async () => {
      const data = await window.platform.products.invoke(analysisWorkspacePolicy.productId, MARKET_ANALYSIS_IPC_METHODS.calendarEventContext, {
        eventKey: selectedEventKey, month: selectedEventMonth, asOf: new Date().toISOString()
      }) as MacroCalendarEventContextResult
      return formatCalendarEventFactContext(data, text.calendarCard.eventContext)
    } } : {})
  } : undefined
  const newsContext = selectedNews ? {
    label: selectedNews.title,
    reference: `[${text.newsSentiment.title}: ${selectedNews.title}]`,
    payload: { itemId: selectedNews.itemId },
    facts: async () => {
      const detail = await newsSentimentClient.getItem({ itemId: selectedNews.itemId, asOf: new Date().toISOString() })
      if (!detail) return `${text.newsSentiment.title}: ${selectedNews.title}`
      const body = detail.bodyExcerpt ?? ''
      return [
        `${text.newsSentiment.title}: ${selectedNews.title}`,
        `${text.newsSentiment.drawer.filters.source}: ${detail.sourceName} · ${detail.publishedAt}`,
        `${text.newsSentiment.labels[detail.polarity] ?? detail.polarity}${typeof detail.strength === 'number' ? ` · 强度 ${detail.strength}/5` : ''}${typeof detail.confidence === 'number' ? ` · ${detail.confidence}%` : ''}`,
        body.slice(0, 3_000)
      ].join('\n')
    }
  } : undefined
  const newsRuntime = useMemo<NewsSentimentUiRuntime>(() => ({
    text: resolveProductText,
    sentimentClient: newsSentimentClient,
    interpretationClient: {
      read: newsInterpretationClient.read,
      request: requestNewsInterpretation,
      readSummary: readInterpretationSummary
    },
    interpretationCopy: newsInterpretationResultCopy,
    aiInterpretationSlot: ProductAiInterpretationSection
  }), [resolveProductText])
  const newsNode = <NewsSentimentUiProvider runtime={newsRuntime}><NewsSentimentFeature
    {...(onOpenSettings === undefined ? {} : { onOpenSettings })}
    onSelectContext={(item) => { onClearSelectedContext?.(); setSelectedNews({ itemId: item.itemId, title: usableTranslatedTitle(item, language) ?? item.title }) }}
  /></NewsSentimentUiProvider>
  return <aside ref={container} className="mi-analysis-agent-workspace" aria-label={t.title}>
    {/* The policy card keeps its own row; the calendar and the news share what is left in half. */}
    {railHeader}
    {/* 宽档的殿：直接挂在这里（栏头之下、日历/舆情之上），整块吃剩余高度、不透明底。 */}
    {hall === undefined ? null : <div className="mi-analysis-agent-workspace__hall" data-agent-hall>{hall}</div>}

    <div className="mi-analysis-agent-workspace__panes" ref={panes}>
    {/* 日历卡那一行搬走后这里只剩一块：不再有可拖的两块，也不留一条空带。
        卡与舆情之间靠 `--mi-agent-gap`（12）隔开——两块都有边框，贴 0 会成 2px 双线。 */}
    {card === undefined ? null : <div className="mi-analysis-agent-workspace__card">{card}</div>}
    {/* 窄档时这一块搬进左抽屉（v3：重点舆情与 AI 结论同住一个面）——同一个节点换个位置，不复制。 */}
    {compact ? null : newsNode}
    </div>
    {/* 窄档：舆情 portal 到左抽屉的挂点上。 */}
    {compact && newsHost ? createPortal(newsNode, newsHost) : null}
  </aside>
}
