import { triggerLinePlainOf } from './analysisTriggerNoteNames'
import { Button } from 'antd'
import { ArrowLeft, ChevronRight, Settings2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { LoadingState } from '@platform/ui/components/loading'
import { StatusPill } from '@platform/ui/components/status-pill'
import { Tabs } from '@platform/ui/components/tabs'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { toReadableConclusionText } from '../../../contracts/marketAnalysisReadableText'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellTimeOfDay } from '@platform/ui/time/shellTimeFormat'
import { withDaySeparators } from './analysisTimelineDays'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { analysisTimelinePaging, analysisTimelinePagingPolicy } from './analysisTimelinePaging'
import { groupCaptionFor, timelineSpansGroups } from './analysisTimelineGrouping'
import { conclusionReadableNames } from './analysisConclusionVocabulary'
import { conclusionSummaryText, conclusionWithoutDirection, readConclusionDirection } from './analysisConclusionBlocks'
import { analysisConclusionDirectionPolicy, localizedDirectionTerm } from './analysisConclusionDirectionPolicy'
import { oneOffTriggerReasons } from './analysisTriggerStatusPresentation'
import { analysisRunInFlight } from './analysisRunInFlight'
import { ANALYSIS_STATUS_KEY, ANALYSIS_STATUS_TONE } from './analysisStatusPresentation'
import { analysisPosterBadgeForRun, analysisPosterBadgeNameOf } from './analysisPosterBadges'
import { mergeFailedBriefings, mergeHallEntries } from './hallBriefingMerge'
import { activateOf, backgroundNewsOf, failureSentenceOf, hallRowExcerptOf, rowOpenLabelOf, runBadgeOf } from './hallBriefingRow'
import type { AnalysisTimelineText, UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'
import { useMarketAnalysisSettings, type MarketAnalysisSettingsRefusal } from './useMarketAnalysisSettings'
import { AnalysisRequestErrorBanner, useDismissibleError } from './AnalysisRequestErrorBanner'
import { AnalysisRequestStatusNote } from './AnalysisRequestStatusNote'
import { AnalysisEntryBadge } from './AnalysisEntryBadge'
import { AnalysisFailuresView } from './AnalysisFailuresView'
import type { AnalysisRefusalsText } from './AnalysisRefusalsBlock'
import { AnalysisRunTargetButton, type AnalysisRunTargetText } from './AnalysisRunTargetButton'
import { AnalysisTriggerStatusLine, type MarketAnalysisTriggerStatusText, type TriggerOriginNames } from './AnalysisTriggerStatusLine'
import { TimelineRowBody } from './TimelineNarrativeBlocks'
import { MarketAnalysisSettingsDialog } from './MarketAnalysisSettingsDialog'

export type MarketAnalysisTimelineText = AnalysisTimelineText & Readonly<{
  /** The calm status shown when a refresh had nothing to do because an analysis already exists. */
  analysisRefreshAlreadyAvailable: string
  workspaceLabel: string
  title: string
  back: string
  empty: string
  /** Optional so partial text objects used outside the full i18n bundle still type-check. */
  readTrace?: string
  /**
   * 规则名与读数名（与详情同一组文案键）：时间轴那一行要说「哪条规则 + 哪天 + 什么读数」。
   * 可选——部分文案对象没有这一组，缺省时只念原因句。
   */
  triggerOrigin?: TriggerOriginNames
  /** 芯片那一行：「方向｜置信度：中」（方向与置信度分开给，模板只有一份）。 */
  narrativeChipDirectionOnly: string
  /** 列表区不再有可见标题（用户 2026-11-18）；这个键只留作可访问名以外的历史字段。 */
  timeline: string
  /** 两个页签：成功（有正文的行）与失败（没有正文的行）。 */
  tabSuccess: string
  tabFailed: string
  /** tablist 的可访问名。 */
  tabsAria: string
  requestInitialAnalysis: string
  refreshAnalysis: string
  runTarget: AnalysisRunTargetText
  /** 失败页那一栏「没跑起来」（请求被拒）：与运行失败角标不同（用户 2026-12-07）。 */
  requestRefusals: AnalysisRefusalsText
  initialAnalysisQueued: string
  initialAnalysisUnavailable: string
  analysisRefreshFailed: string
  /** 冻结排上了但还没结束：这是「在跑」，不是失败。 */
  analysisPreparing: string
  /** 冻结链的内部校验没过：重试不会自己好，句子要说清这一点。 */
  analysisInternalFailure: string
  /** The bounded wait ended while the run was still queued/running. */
  analysisPublished: string
  analysisStillRunning: string
  /** 这次刷新没读出来、旧条目还在：说清屏幕上是上一次的读数。 */
  analysisRefreshStale: string
  analysisServiceNotReady: string
  /** 请求被拒是因为没有可用的模型：一次冻结都没排，读者要去看模型设置。 */
  analysisProviderNotReady: string
  /** 请求被拒是因为引不出可核对的证据（原始记录可能已不在保留期）：换最新一条，不是重试。 */
  analysisInsufficientEvidence: string
  retryAnalysis: string
  /** Label of the control that puts an error banner away. */
  dismissError: string
  /** Settings surface: the switch, the model, and the reasons a save was refused. */
  settings: string
  settingsTitle: string
  analysisEnabled: string
  analysisEnabledHint: string
  analysisModel: string
  modelFollowDefault: string
  /** Prefix for "this is the platform's default assistant model, not an explicit pick". */
  followsDefaultPrefix: string
  enableAnalysis: string
  analysisOffHint: string
  refusalModelUnconfigured: string
  refusalModelUnavailable: string
  refusalFailed: string
  saving: string
  save: string
  cancel: string
  summaryVersion: string
  evidenceCount: string
  analysisRun: string
  loadMore: string
  /** 「最近一次判定」那一组（含规则依据）；类型住在组件旁边，这里只引用。 */
  triggerStatus: MarketAnalysisTriggerStatusText
  /**
   * Names for the event kinds. Optional so a partial text object (a test, an older bundle) still
   * renders: the caption then falls back to the event's own subject.
   */
  groupTypes?: Record<string, string>
  /** 新闻分组那行标题的解释位：`背景新闻：{title}`。与「最近一次判定」分开，不拼成一行。 */
  groupBackground: string
}>

type Props = Readonly<{
  text: MarketAnalysisTimelineText
  timeline: UseMarketAnalysisTimelineResult
  /**
   * 内嵌变体（用户 2026-11-30）：只画「成功」那一列的行与日期条，不画页头、页签与「更多」
   * ——主抽屉要的是一段可滚的时间轴，完整历史仍在 `AnalysisTimelineDrawer`。两处**同一份数据、
   * 同一个 hook**，只是容器不同，不是第二个数据源。
   */
  embedded?: boolean
  /**
   * 只列失败行（用户 2026-12-01「失败明细」抽屉）：成功的时间轴在主抽屉里已经有了，这里是同一份
   * 数据的第二个视图，**不许重复列成功**，也不画页签。
   */
  failuresOnly?: boolean
  onBack?: () => void
  onSelect?: (entry: MarketAnalysisTimelineEntry) => void
  onOpenDetail?: (entry: MarketAnalysisTimelineEntry) => void
  onOpenDailyBriefing?: (edition: Readonly<{ editionDate: string; periodId: string }>) => void
  /** 日历播报行点开：去日历看那一场（按发布时刻所在的那个月）。 */
  onOpenCalendar?: (month: string) => void
  /**
   * 由宿主提供「打开 AI 分析设置」的入口。给了它，这一屏就不再自己挂一个设置对话框：
   * 同一个设置面两个草稿，保存的先后会互相覆盖，读者也无从知道自己在改哪一份。
   */
  onOpenSettings?: () => void
}>

/**
 * Timeline list surface. It renders only the list and the request controls; the
 * node detail is surfaced by the main-area drawer so the same conclusion is not
 * rendered in two places. Data and selection state come from the shared
 * workspace hook.
 */
export function MarketAnalysisTimeline({ onBack, text, timeline, onSelect, onOpenDetail, onOpenSettings, onOpenDailyBriefing, onOpenCalendar, embedded = false, failuresOnly = false }: Props): React.ReactElement {
  const { state, attempt, requestState } = timeline
  // `loading` is only the short request leg; the run itself stays `queued` while it works, so the
  // button's own icon must spin for both states instead of freezing next to a disabled label.
  //
  // 「正在解析」**不能只看本窗口发起的请求**：自动跑起来、或别处触发的运行，`requestState` 是 `idle`，
  // 按钮就会亮着、点下去被服务端单飞拦——读者体感是「能点但没用」。所以禁用读**时间轴条目**里有没有
  // `running`，和那一行用同一个派生值（一处事实一处定义，两处一分叉就又会「能点但没反应」）。
  // 派生只有一处（`analysisRunInFlight`）：主抽屉标题行那颗「立即分析」也读它。
  const analysisInFlight = analysisRunInFlight({ state, requestState })
  const formatTime = useShellTimeFormat()
  const timeZone = useShellTimeZone()
  const resolveProductText = useProductTextKey()
  // An attempt that ended without publishing, kept so an empty list can say why it is empty.
  const failedAttempt = attempt && !['queued', 'running', 'succeeded'].includes(attempt.status) ? attempt : undefined
  // Three failures can be on screen, and each is put away on its own: the request the reader just
  // made, the request that could not start, and the persisted attempt behind an empty list.
  // 「有东西可看」= 运行行或日报行：日报行不是运行，但有它就不该说「暂无」，也不该把整个列表藏起来。
  const hallRows = state.entries.length > 0 || (timeline.state.briefings?.length ?? 0) > 0 || (timeline.state.broadcasts?.length ?? 0) > 0
  const refreshError = useDismissibleError(requestState === 'failed' && hallRows)
  const initialError = useDismissibleError(requestState === 'failed' && !hallRows)
  // `failed` 是「上一次读失败」，不是「一条都没有」（`useMarketAnalysisTimeline` 置真时不清 entries）；整块错误面只在真的一条都没有时出现。
  const listUnreadable = state.failed && state.entries.length === 0
  /**
   * 「请求被拒」那一行里的「哪一档」：走与时间轴行同一张徽记表（`analysisPosterBadgeNameOf`），
   * 认不出（没有 moduleId）就写「来源未知」——不编一个模块名。
   */
  const moduleNameOfRefusal = (moduleId: string | null): string =>
    analysisPosterBadgeNameOf(analysisPosterBadgeForRun({ moduleId, triggerKey: undefined }), resolveProductText)
    ?? resolveProductText('pages.intelligence.portal.analysisWorkspace.triggerOrigin.unknown')
  const attemptError = useDismissibleError(Boolean(failedAttempt) && requestState !== 'loading' && requestState !== 'queued'
    && !state.loading && !state.failed && state.entries.length === 0)
  // While a run is in flight the action is unavailable, so its label stays the request it was:
  // it used to become the whole queued sentence, which duplicated the status line below it and
  // re-widened the button on every request.
  const actionLabel = attempt && !['queued', 'running'].includes(attempt.status) ? text.retryAnalysis : text.requestInitialAnalysis
  const language = useShellLanguage()
  // Only a list that mixes events needs the caption: scoped to one event, it would repeat the same
  // line on every row. The page is read across groups, so this is usually on.
  const spansGroups = timelineSpansGroups(state.entries)
  const groupTypes = text.groupTypes ?? {}
  const settingsState = useMarketAnalysisSettings()
  // `undefined` means "not read yet". Only an explicit `false` draws the mask: a read that failed
  // must not cover a panel whose capability is in fact enabled.
  const analysisEnabled = settingsState.settings?.enabled
  const masked = analysisEnabled === false
  const [settingsOpen, setSettingsOpen] = useState(false)
  const refusalText = (refusal: MarketAnalysisSettingsRefusal | undefined): string | undefined =>
    refusal === 'model-unconfigured' ? text.refusalModelUnconfigured
      : refusal === 'model-unavailable' ? text.refusalModelUnavailable
        : refusal === 'failed' ? text.refusalFailed
          : undefined
  // Eight at a time; reaching the end of what is shown brings the next eight in (instantly while the workspace still holds read nodes, by reading on once it does not).
  const [pagesSuccess, setPagesSuccess] = useState(1)
  const [pagesFailed, setPagesFailed] = useState(1)
  const [tab, setTab] = useState<'success' | 'failed'>('success')
  // 成功页 = 有正文的行（已发布 / 过期 / 已替代）＋「正在解析」。时间轴首屏仍会按旧规则补进
  // 最多 20 条 failed 行——那是旧行为，**失败页不再用它们**（否则与新读口重复），所以这里滤掉。
  // 日报那一栏与运行行按时刻混排（薄层在 mergeHallEntries：换单栏只改那一处）。
  const hallEntries = mergeHallEntries(state.entries, timeline.state.briefings, timeline.state.broadcasts)
  const successEntries = hallEntries.filter((entry) => entry.status !== 'failed')
  // 失败页 = 「所有失败」，来自按运行分页的独立读口（`listFailedRuns`），与上面那条读各走各的游标。
  const failedEntries = mergeFailedBriefings(timeline.failedRuns.entries, timeline.state.briefings)
  // 两个页签各自算「已经翻到几条」：一边翻到 40 条不会把另一边也撑开，切回来也不退回首页。
  const shownSuccess = analysisTimelinePaging(successEntries.length, pagesSuccess)
  const shownFailed = analysisTimelinePaging(failedEntries.length, pagesFailed)
  const shown = tab === 'failed' ? shownFailed : shownSuccess
  /**
   * 「加载更多」只在**真有下一页**时出现（用户 2026-11-30 截图：空列表底下挂着一颗点了没用的按钮）。
   *
   * 两条同时成立才渲染：这一页已经有内容（空列表与「已到底」都不出），且还有未读的或被裁掉的，
   * 或服务端给了下一页游标。失败明细与主抽屉的时间轴走同一份判断，不各写一遍。
   */
  const pageHasEntries = (failuresOnly ? failedEntries : tab === 'failed' ? failedEntries : successEntries).length > 0
  const pageHasMore = failuresOnly || tab === 'failed'
    ? shownFailed.hasUnread || Boolean(timeline.failedRuns.nextCursor)
    : shownSuccess.hasUnread || Boolean(state.nextCursor)
  const canPull = pageHasEntries && pageHasMore
  /** 失败明细只有失败那一页；页签模式下按当前页签。 */
  const failedPage = failuresOnly || tab === 'failed'
  const revealMore = (): void => {
    if (failedPage) {
      setPagesFailed(current => current + 1)
      if (!shownFailed.hasUnread) timeline.loadMoreFailedRuns()
      return
    }
    setPagesSuccess(current => current + 1)
    if (!shownSuccess.hasUnread) timeline.loadMore()
  }
  // 第一次打开失败页才去读（不给每次挂载都多一次 IPC）；读失败过则再点一次就是重试。
  useEffect(() => {
    // 失败明细一挂载就要读失败列（它只有这一页，没有页签可切）。
    if (failedPage) timeline.ensureFailedRuns()
  }, [failedPage])
  // The pull is a scroll, not a click: the sentinel at the end of the list is watched, and reading
  // the latest state through a ref keeps one observer alive across the pulls it triggers.
  const pullTarget = useRef<HTMLDivElement>(null)
  const revealMoreRef = useRef(revealMore)
  revealMoreRef.current = revealMore
  /**
   * 一次一拉（2026-12-10「有分析就卡」）。
   *
   * 哨兵还在视口里时，`revealMore` 每次都会 `setPagesSuccess(+1)`；连着一帧内命中多次就会
   * 连翻好几页、连着渲染——`Maximum update depth exceeded` 那条日志正是这么打出来的。
   * 这里把「同帧只拉一次」写进 ref：命中后立即关闸，下一帧再开。**不靠减少分析触发来降 CPU**
   * （那是把症状让给用户），修的是这里的重复触发本身。
   */
  const pullInFlight = useRef(false)
  /** 频率诊断：一秒钟内被触发超过这个数，就把调用栈打一次（只打一次），供定位自激循环。 */
  const pullBurst = useRef({ windowStart: 0, count: 0, reported: false })
  const reportPullBurst = (): void => {
    const now = Date.now()
    const burst = pullBurst.current
    if (now - burst.windowStart > 1_000) { burst.windowStart = now; burst.count = 0; burst.reported = false }
    burst.count += 1
    if (burst.count <= 20 || burst.reported) return
    burst.reported = true
    console.log(JSON.stringify({
      marker: 'MI_TIMELINE_PULL_BURST', pullsInWindow: burst.count,
      stack: new Error('timeline-pull-burst').stack?.split('\n').slice(1, 12).join(' | ')
    }))
  }
  const requestPull = (): void => {
    if (pullInFlight.current) return
    // 上一次「加载更多」还没回来就不再要下一页：等它回来自然会把哨兵推下去。
    if (timeline.state.loading) return
    pullInFlight.current = true
    reportPullBurst()
    revealMoreRef.current()
    // 下一帧再开闸：同一帧里的多次命中只算一次。（用 `window.setTimeout` 而不是全局 rAF：
    // 树上有守卫禁止无本地绑定的 `typeof requestAnimationFrame` 引用。）
    window.setTimeout(() => { pullInFlight.current = false }, 0)
  }
  useEffect(() => {
    const target = pullTarget.current
    // The button below is the same action for a keyboard: without an observer (or without a sentinel)
    // nothing is lost, it is simply pressed instead of reached.
    if (!target || typeof IntersectionObserver !== 'function') return undefined
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) requestPull()
    }, { rootMargin: `0px 0px ${analysisTimelinePagingPolicy.loadAheadPx}px 0px` })
    observer.observe(target)
    return () => observer.disconnect()
  }, [canPull])

  /** 一行时间轴节点：两个页签共用这一份，行为与样式一字不改。 */
  const renderEntry = (entry: MarketAnalysisTimelineEntry): React.ReactElement => {
  const rowExcerpt = hallRowExcerptOf(entry)
  const direction = rowExcerpt === undefined ? entry.direction ?? readConclusionDirection(entry.safeExcerpt ?? '') : undefined
  /**
   * 新闻分组的标题是**背景**，不是触发（用户 2026-11-21）：类型单独一行，标题另起一行写
   * 「背景新闻：…」。以前两者拼成「消息面 · 标题」，读者会把标题读成这次分析的原因，
   * 而真正的触发在下面那行「最近一次判定」。其它分组类型照旧（`宏观 · CPI` 那种是它的名字）。
   */
  const sentimentGroup = spansGroups && entry.groupType === 'sentiment'
  const backgroundNews = spansGroups ? backgroundNewsOf(entry) : null
  const groupCaption = spansGroups && !sentimentGroup ? groupCaptionFor(entry, groupTypes) : null
  // 一次运行一行：`runKey` 在「解析中 → 已发布 / 失败」之间不变，React 复用同一行；老的没有就退。
  const rowKey = entry.runKey ?? entry.analysisRunId ?? entry.id
  // `running` 没有摘要、点开只会空白，渲染成不可点；`failed` 有了具名原因与原始输出，点得开。
  const selectable = entry.status !== 'running'
  const onActivate = activateOf(entry, { onOpenDailyBriefing, onOpenCalendar, timeZone, onSelect, select: () => void timeline.select(entry) })
  // `failed` 行给一句人话原因；未知码不印码，药丸本身已经说了「解析失败」。
  const failureDetail = failureSentenceOf(entry, text, resolveProductText)
  const selected = state.selected?.id === entry.id
  // 徽记：一次运行一枚生肖（用户 2026-11-30 定）。模块只从运行行带出来的 `moduleId` 取，
  // 渲染层不解析触发键；`triggerKey` 只在「没有模块归属」时用来判盘口/重跑两种非模块触发。
  // 两个都没带＝这条记录没带，不贴徽记也不顶「来源未知」——两者是不同的事实。
  const runBadge = runBadgeOf(entry)
  // 徽记右边的名字（干支名 · 来源名）由 `analysisPosterBadgeNameOf` 一处拼：与徽记同一枚键。
  const badgeName = analysisPosterBadgeNameOf(runBadge, resolveProductText)
  const content = <>
      <AnalysisEntryBadge runBadge={runBadge} />
      <span className="mi-analysis-timeline__body">
      {/* 头行：来源名（当昵称）· 时刻 · 状态牌。状态牌是 head 的**直接子元素**，
          既不进 `data-truncate` 的容器，也不与截断共用一行——它必须永远完整。 */}
      <span className="mi-analysis-timeline__head" data-analysis-head="true">
        {badgeName === undefined ? null : <span className="mi-analysis-timeline__who" data-truncate="true">{badgeName}</span>}
        {/* 日期由每屏的日期条表达，行内只留时分秒（用户 2026-11-30 定）。 */}
        <time className="mi-analysis-timeline__time">{formatShellTimeOfDay(entry.occurredAt, { timeZone, precision: 'second' }) ?? formatTime(entry.occurredAt, 'second')}</time>
        <StatusPill labelKey={ANALYSIS_STATUS_KEY[entry.status]} resolveText={resolveProductText} tone={ANALYSIS_STATUS_TONE[entry.status]} />
      </span>
      {/* Which event this row is about. Two conclusions published seconds apart are two
          different events; without the name they read as one conclusion posted twice. */}
      {backgroundNews ? <small className="mi-analysis-timeline__group-background" data-group-background={backgroundNews}>{text.groupBackground.replace('{title}', backgroundNews)}</small> : null}
      {groupCaption ? <small className="mi-analysis-timeline__group">{groupCaption}</small> : null}
      {failureDetail ? <small className="mi-analysis-timeline__failure">{failureDetail}</small> : null}
      {/* 四段各自成块（旧记录一行）；判据见 TimelineRowBody。 */}
      <TimelineRowBody
        entry={entry}
        directionText={direction === undefined ? undefined : localizedDirectionTerm(direction, language)}
        rowExcerpt={rowExcerpt}
        excerptFallback={entry.safeExcerpt === null ? undefined : toReadableConclusionText(conclusionWithoutDirection(entry.safeExcerpt), conclusionReadableNames, language)}
        triggerOrigin={text.triggerOrigin}
        language={language}
        chipTemplates={{ directionOnly: text.narrativeChipDirectionOnly }}
      />
      {entry.triggerStatus ? <AnalysisTriggerStatusLine
        status={entry.triggerStatus}
        text={text.triggerStatus}
        oneOff={oneOffTriggerReasons.has(entry.triggerStatus.reasonCode)}
        formatDecidedAt={(instant) => formatTime(instant, 'second')}
        {...(text.triggerOrigin === undefined ? {} : {
          ruleNames: text.triggerOrigin.rule,
          valueNames: text.triggerOrigin.value,
          ruleUnnamed: text.triggerOrigin.ruleUnnamed,
          plain: triggerLinePlainOf(text, language) // 与详情同一个纯函数：2026-12-10 漏改的根因防线
        })}
      /> : null}
      </span>
      {selectable ? <ChevronRight className="mi-analysis-timeline__chevron" size={14} aria-hidden="true" /> : null}
  </>
  // A row, not a button: the whole line is one action (select and open this conclusion), and
  // it is registered as a clickable row in the exception list. Selection is announced with
  // `aria-current`, never by background colour alone, and the chevron shows the row is openable.
  return selectable
    ? <button className={`mi-analysis-timeline__entry${selected ? ' is-selected' : ''}`} key={rowKey} data-entry-status={entry.status} onClick={onActivate} type="button" aria-current={selected ? 'true' : undefined} aria-label={rowOpenLabelOf(entry, resolveProductText, formatTime(entry.occurredAt))}>{content}</button>
    : <div className="mi-analysis-timeline__entry mi-analysis-timeline__entry--static" key={rowKey} data-entry-status={entry.status}>{content}</div>
  }

  /** 按显示日分组（规则在 `analysisTimelineDays`，三个视图共用一份）。 */
  const renderDays = (entries: readonly MarketAnalysisTimelineEntry[]): React.ReactElement[] =>
    withDaySeparators(entries, timeZone, renderEntry)

  return (
    <section className="mi-analysis-timeline" aria-label={text.title} data-analysis-enabled={analysisEnabled === undefined ? 'unknown' : String(analysisEnabled)}>
      {!embedded && !failuresOnly && <header className="mi-analysis-timeline__header" aria-hidden={masked || undefined}>
        <div><p>{text.workspaceLabel}</p><h1>{text.title}</h1></div>
        <div>
          <Button className="mi-analysis-timeline__settings" onClick={() => (onOpenSettings === undefined ? setSettingsOpen(true) : onOpenSettings())} icon={<Settings2 aria-hidden="true" size={14} />}>{text.settings}</Button>
          {onBack ? <Button className="mi-analysis-timeline__back" onClick={onBack} icon={<ArrowLeft aria-hidden="true" size={15} />}>{text.back}</Button> : null}
          {/* The one analysis action sits at the far right, where a separate refresh button used to
              be: the list refreshes itself (live poll, focus), so a second control that only re-read
              it was an action that could not change anything a reader cares about. */}
          {/* 页头这一下重跑的是**最新那条所属的组**。2026-11-20 去掉了「消息面组不给」那层：
              手动入口现在永远走市场线（`requestInitialMarketAnalysis` 不再分流去新闻解读），
              点它产出的就是市场分析，藏掉反而是把一个已经安全的入口藏起来。 */}
          {state.entries.length > 0 ? <div className="mi-analysis-timeline__reanalyse">
            {/* 点「立即分析」先选跑哪一档（用户 2026-12-07 09:5x）：五条链路，默认酉鸡＝原行为。 */}
            <AnalysisRunTargetButton inFlight={analysisInFlight} label={text.refreshAnalysis}
              onRun={target => void timeline.requestRefreshAnalysis(target)} text={text.runTarget} />
          </div> : null}
        </div>
      </header>}
      <div className="mi-analysis-timeline__workspace-wrap">
      <div className="mi-analysis-timeline__workspace" aria-hidden={masked || undefined}>
        {/* 列表区不再有可见标题（用户 2026-11-18：那一行不要了，内容上移）；可访问名交给 Tabs 那组页签与 aside。 */}
        <aside className="mi-analysis-timeline__list" aria-label={text.timeline} data-embedded={embedded ? 'true' : undefined}>
          {state.loading ? <LoadingState label={text.loading} minHeight={160} /> : null}
          {/* 读失败要能重试：一句「暂不可用」既没出口也不说明「不是没有」，读者只能猜。
              句子复用产品既有那句「这项数据暂时读不到，不是你没有」；**只在一条都没有时**才占整块
              （有内容还挂着这块，就是同一屏两处报错、两个重试——用户 2026-12-01 真机）。 */}
          {listUnreadable && !failuresOnly ? <StateView
            action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => void timeline.load() }}
            productReason={{
              key: 'mi.analysisTimeline.listUnreadable',
              resolve: (key, _params) => key === 'mi.analysisTimeline.listUnreadable'
                ? resolveProductText('pages.intelligence.portal.data.drawerUnavailable')
                : ''
            }}
            reasonCode="unreadable"
            size="md"
            state="error"
          /> : null}
          {state.lastRead && text.readTrace ? <p className="mi-analysis-timeline__state" data-timeline-read={state.lastRead}>{text.readTrace}：{state.lastRead}</p> : null}
          {/* 一行状态说明：哪些档出句子、哪些档只在已有记录时出，全在 AnalysisRequestStatusNote 那张表里。 */}
          <AnalysisRequestStatusNote hasEntries={hallRows} listStale={state.failed === true && state.entries.length > 0 && requestState !== 'failed'} requestState={requestState} text={text} />
          {refreshError.visible ? <AnalysisRequestErrorBanner
            // A run that finished without publishing is not a request that failed: the click was
            // accepted, the analysis was rejected. Saying "the request did not go through" for
            // both made a rejected model answer look like a dead button.
            message={timeline.requestFailure === 'run' ? text.attemptFailed : text.analysisRefreshFailed}
            // Only a run failure has a reason. A refused click must not inherit the previous
            // attempt's reason, which would attribute an old run's defect to this request.
            detail={timeline.requestFailure === 'run' && attempt?.failureCode ? text.failureReasons[attempt.failureCode] : undefined}
            dismissLabelKey="pages.intelligence.portal.analysisTimeline.dismissError"
            onDismiss={refreshError.dismiss}
          /> : null}
          {/* 整份列表一条都没有：保持原来的「首次分析」块，不摆两个空页签再在底下放一次按钮。 */}
          {!state.loading && !state.failed && !hallRows ? <>
            {/* 整份列表为空时仍用产品那句（页签不出现，也不摆两个空态）。 */}
            <p className="mi-analysis-timeline__state">{text.empty}</p>
            {failedAttempt && attemptError.visible ? <AnalysisRequestErrorBanner
              message={text.attemptFailed}
              detail={text.failureReasons[failedAttempt.failureCode ?? ''] ?? text.initialAnalysisFailed}
              meta={[`${text.analysisRun}：${failedAttempt.id}`, `${text.evidenceCount}：${failedAttempt.evidenceCount}`]}
              dismissLabelKey="pages.intelligence.portal.analysisTimeline.dismissError"
              onDismiss={attemptError.dismiss}
            /> : null}
            {/* The label stays a label; the queued sentence below is the only place it is said.
                **这一颗不按组类别门控，不是漏了**：它只在这一分支出现，而这里 `state.entries` 为空，
                拿不到任何组；同时 `getLatestAttempt` 在主进程只返回**市场线**的运行
                （`marketAnalysisIpc.ts`，`analysisKind: 'market'`），消息面的运行永远不会成为这里的
                「重新分析」。所以它不构成「点了没反应」的入口。 */}
            <Button loading={requestState === 'loading'} disabled={requestState === 'loading' || requestState === 'queued' || requestState === 'preparing'} onClick={() => void timeline.requestInitialAnalysis()}>{actionLabel}</Button>
            {requestState === 'queued' ? <p role="status" className="mi-analysis-timeline__state">{text.initialAnalysisQueued}</p> : null}
            {requestState === 'unavailable' ? <p role="alert" className="mi-analysis-timeline__state">{text.initialAnalysisUnavailable}</p> : null}
            {initialError.visible ? <AnalysisRequestErrorBanner
              message={text.initialAnalysisFailed}
              dismissLabelKey="pages.intelligence.portal.analysisTimeline.dismissError"
              onDismiss={initialError.dismiss}
            /> : null}
          </> : null}
          {/* 两个页签：成功＝有正文的行，失败＝没有正文的行。两块面板都真渲染（Tabs 全部挂载、
              非活动的加 hidden），行渲染共用 `renderEntry`，分页与「加载更多」两边都在。 */}
          {failuresOnly
            ? <AnalysisFailuresView
              emptyKind="sentence"
              entries={failedEntries}
              failed={timeline.failedRuns.failed === true}
              formatTime={(iso) => formatTime(iso, 'minute')}
              loading={timeline.failedRuns.loading}
              moduleNameOf={moduleNameOfRefusal}
              onRetry={() => void timeline.ensureFailedRuns()}
              refusals={timeline.failedRuns.refusals}
              renderDays={(entries) => renderDays(entries)}
              resolveText={resolveProductText}
              shown={failedEntries.slice(0, shownFailed.visible)}
              text={{ loading: text.loading, noFailedRuns: resolveProductText('pages.intelligence.portal.analysisTimeline.noFailedRuns'), unreadable: resolveProductText('pages.intelligence.portal.data.drawerUnavailable'), refusals: text.requestRefusals }}
            />
            // 四态互斥（用户 2026-12-07 16:0x：同一屏既「读取失败」又「这里还没有内容」）：
            // 空态由上面那块「一条都没有」负责，这里不再画第二个；读不出时更不许画。
            : embedded ? (listUnreadable || successEntries.length === 0
              ? null
              : renderDays(successEntries.slice(0, shownSuccess.visible)))
            : hallRows ? <Tabs
            items={[
              { value: 'success', labelKey: 'pages.intelligence.portal.analysisTimeline.tabSuccess' },
              { value: 'failed', labelKey: 'pages.intelligence.portal.analysisTimeline.tabFailed' }
            ]}
            value={tab}
            onChange={(next) => setTab(next === 'failed' ? 'failed' : 'success')}
            ariaLabelKey="pages.intelligence.portal.analysisTimeline.tabsAria"
            resolveText={resolveProductText}
            panels={{
              success: listUnreadable ? null : successEntries.length === 0 ? <StateView reasonCode="not-yet" size="md" state="empty" />
                : <>{renderDays(successEntries.slice(0, shownSuccess.visible))}</>,
              failed: <AnalysisFailuresView
                emptyKind="state"
                entries={failedEntries}
                failed={timeline.failedRuns.failed === true}
                formatTime={(iso) => formatTime(iso, 'minute')}
                loading={timeline.failedRuns.loading}
                moduleNameOf={moduleNameOfRefusal}
                onRetry={() => void timeline.ensureFailedRuns()}
                refusals={timeline.failedRuns.refusals}
                renderDays={(entries) => renderDays(entries)}
                resolveText={resolveProductText}
                shown={failedEntries.slice(0, shownFailed.visible)}
                text={{ loading: text.loading, noFailedRuns: resolveProductText('pages.intelligence.portal.analysisTimeline.noFailedRuns'), unreadable: resolveProductText('pages.intelligence.portal.data.drawerUnavailable'), refusals: text.requestRefusals }}
              />
            }}
          /> : null}
          {canPull ? <div className="mi-analysis-timeline__pull" ref={pullTarget}>
            {/* Kept as a real control beside the scroll: a keyboard or screen-reader reader cannot
                perform a pull, and it is also what the sentinel above is measured against. */}
            <Button disabled={state.loading} onClick={revealMore}>{text.loadMore}</Button>
          </div> : null}
        </aside>
      </div>
      </div>
      {/* The mask covers the whole module, the title row included: with the capability off there is
          nothing in the header to act on, and the one action on the mask opens the same dialog the
          header's settings button would. */}
      {masked ? <div className="mi-analysis-timeline__mask" role="region" aria-label={text.analysisOffHint}>
        <div className="mi-analysis-timeline__mask-body">
          <p>{text.analysisOffHint}</p>
          <div>
            <Button type="primary" onClick={() => (onOpenSettings === undefined ? setSettingsOpen(true) : onOpenSettings())}>{text.enableAnalysis}</Button>
          </div>
          {refusalText(settingsState.refusal) ? <p role="alert">{refusalText(settingsState.refusal)}</p> : null}
        </div>
      </div> : null}
      {/* 宿主给了入口就不再挂第二个对话框：一份草稿，一处保存。 */}
      {onOpenSettings === undefined ? <MarketAnalysisSettingsDialog
        onClose={() => setSettingsOpen(false)}
        open={settingsOpen}
        text={text}
      /> : null}
    </section>
  )
}
