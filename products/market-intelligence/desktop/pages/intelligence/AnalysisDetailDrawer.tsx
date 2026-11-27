import { useEffect } from 'react'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { AnalysisConclusionDetail, type AnalysisDetailText } from './AnalysisConclusionDetail'
import { ANALYSIS_STATUS_KEY, ANALYSIS_STATUS_TONE } from './analysisStatusPresentation'
import { MiSideDrawer } from './MiSideDrawer'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

export type AnalysisDetailDrawerText = Readonly<{ closeDetail: string; detailUnavailable: string }>

type Props = Readonly<{
  text: AnalysisDetailText
  /** Workspace-level copy, kept separate so timeline keys cannot shadow chat keys. */
  workspaceText: AnalysisDetailDrawerText
  timeline: UseMarketAnalysisTimelineResult
  /** The timeline entry whose detail the drawer shows; undefined keeps it closed. */
  openEntry?: MarketAnalysisTimelineEntry
  /** 打开这一层的那颗元素：关掉后焦点回到它（由布局在点开的那一刻抓住）。 */
  returnFocusTo?: HTMLElement | null
  /** 上面还压着一层（抽屉后开）：Esc 让给它，一层只关一层。谁在上由布局按槽位算好传进来。 */
  escYields?: boolean
  onOpenChange: (entry: MarketAnalysisTimelineEntry | undefined) => void
}>

/**
 * 节点详情抽屉：盖住容器半个宽度的 inline 层，**带遮罩**（用户 2026-11-27：所有侧边抽屉都要有遮罩）。
 *
 * 遮罩在时容器里其余内容 `inert`——指针、Tab、读屏都进不去（由 `MiSideDrawer` 从壳里做，不是这里）。
 * 但遮罩只盖**这一屏**，容器外（外壳导航那一圈）照旧可点：它是容器内模态，不是整窗模态，也不写
 * `aria-modal`。Esc、遮罩与关闭键走同一条 `onClose`；关掉只是收起来，选中的节点与聊天绑定照旧保留。
 *
 * **关掉后焦点回到打开它的那颗元素**：抓取在这一层之外——布局点开的那一刻（`setOpenEntry`）取，
 * 因为壳不知道读者点的是哪一行/哪一颗；这里再抓就晚了（抽屉一挂上，兄弟已 `inert`，焦点被收走）。
 * 送回由壳（`MiSideDrawer`）做：它先撤 `inert` 再回焦，顺序在壳里，这里只把元素传下去。
 *
 * **这一层挂在布局根上**（`__panes` 的兄弟，不是看板里的子节点）：抽屉一开 `__panes` 整层 `inert`，
 * 放在里面的层 z 再高也**点不动**——2026-11-27 真机就是这条。遮罩因此盖满整个布局根，槽位由公共根上
 * 的 `data-detail-layer` 给（样式表那一处），这里不再自己算层级。
 */
export function AnalysisDetailDrawer({ text, workspaceText, timeline, openEntry, returnFocusTo, escYields = false, onOpenChange }: Props): React.ReactElement | null {
  const formatTime = useShellTimeFormat()
  const resolveProductText = useProductTextKey()
  const openEntryId = openEntry?.id
  // The drawer may be opened from the conclusion card as well as from the
  // timeline, so it primes its own detail read.
  useEffect(() => { if (openEntry) timeline.ensureDetail(openEntry) }, [openEntryId])

  if (!openEntry) return null
  const detail = timeline.details[openEntry.id]
  const pending = timeline.detailState[openEntry.id]
  return <MiSideDrawer title={text.detail} closeLabel={workspaceText.closeDetail} onClose={() => onOpenChange(undefined)}
    returnFocusTo={returnFocusTo}
    escYields={escYields}
    meta={<><time>{formatTime(openEntry.occurredAt, 'second')}</time><StatusPill labelKey={ANALYSIS_STATUS_KEY[openEntry.status]} resolveText={resolveProductText} tone={ANALYSIS_STATUS_TONE[openEntry.status]} /></>}>
    {!detail && pending !== 'unavailable' ? <LoadingState label={text.loading} minHeight={200} /> : null}
    {/* 读不到不是「没有这条分析」：走统一状态面，句子仍是本产品那句（只覆盖原因格），
        动作是真重读这一个节点——自动重试停了之后，读者还留着一个出路。 */}
    {!detail && pending === 'unavailable' ? <StateView
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => timeline.ensureDetail(openEntry) }}
      productReason={{
        key: 'mi.analysisDetail.unavailable',
        resolve: (key, _params) => key === 'mi.analysisDetail.unavailable' ? workspaceText.detailUnavailable : ''
      }}
      reasonCode="unreadable"
      size="md"
      state="error"
    /> : null}
    {detail ? <AnalysisConclusionDetail
      detail={detail}
      // 手动重跑永远走市场线（2026-11-20 去掉了按组类别藏按钮）：这一屏点下去产出的就是市场分析。
      onRegenerate={() => { void timeline.regenerateConclusion(openEntry.eventGroupId) }}
      text={text} /> : null}
  </MiSideDrawer>
}
