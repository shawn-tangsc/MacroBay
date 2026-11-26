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
  onOpenChange: (entry: MarketAnalysisTimelineEntry | undefined) => void
}>

/**
 * 节点详情抽屉：盖住容器半个宽度的 inline 层，**带遮罩**（用户 2026-11-27：所有侧边抽屉都要有遮罩）。
 *
 * 遮罩在时容器里其余内容 `inert`——指针、Tab、读屏都进不去（由 `MiSideDrawer` 从壳里做，不是这里）。
 * 但遮罩只盖**这一屏**，容器外（外壳导航那一圈）照旧可点：它是容器内模态，不是整窗模态，也不写
 * `aria-modal`。Esc、遮罩与关闭键走同一条 `onClose`；关掉只是收起来，选中的节点与聊天绑定照旧保留。
 *
 * **关掉后焦点回到打开它的那颗元素**：抓取**不在这里**，在布局点开这一层的那一刻（`setOpenEntry`）
 * ——这里再抓就晚了：抽屉一挂上，容器里其余兄弟已 `inert`，焦点先被浏览器收走。
 *
 * 送回的那一下也在这一层收口：触发处多半就是被 `inert` 的那个兄弟，而壳（`MiSideDrawer`）的
 * `returnFocusTo` 收尾与它自己撤 `inert` 在同一个 commit 里先后紧挨着，focus 落在还 inert 的子树
 * 上是空操作。这里等一个 microtask（撤 `inert` 已在提交里完成）再送，焦点才真的回得去。
 *
 * 不送的话焦点留在 body，键盘读者得从头再走一遍。
 */
export function AnalysisDetailDrawer({ text, workspaceText, timeline, openEntry, returnFocusTo, onOpenChange }: Props): React.ReactElement | null {
  const formatTime = useShellTimeFormat()
  const resolveProductText = useProductTextKey()
  const openEntryId = openEntry?.id
  useEffect(() => {
    if (!openEntryId || !returnFocusTo) return undefined
    return () => { queueMicrotask(() => { if (returnFocusTo.isConnected) returnFocusTo.focus() }) }
  }, [openEntryId, returnFocusTo])
  // The drawer may be opened from the conclusion card as well as from the
  // timeline, so it primes its own detail read.
  useEffect(() => { if (openEntry) timeline.ensureDetail(openEntry) }, [openEntryId])

  if (!openEntry) return null
  const detail = timeline.details[openEntry.id]
  const pending = timeline.detailState[openEntry.id]
  return <MiSideDrawer title={text.detail} closeLabel={workspaceText.closeDetail} onClose={() => onOpenChange(undefined)}
    returnFocusTo={returnFocusTo}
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
