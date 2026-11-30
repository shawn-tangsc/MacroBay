import { useEffect, useState } from 'react'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineClient'
import { AnalysisConclusionDetail, type AnalysisDetailText, type AnalysisRegenerateNotice } from './AnalysisConclusionDetail'
import { readAnalysisRunRawOutput, readAnalysisRunSession } from '../../shared/ipc/marketAnalysisFailureClient'
import { AnalysisFailurePanel } from './AnalysisFailurePanel'
import { AnalysisRunSessionEntry } from './AnalysisRunSessionEntry'
import { openBriefingSessionWithShell } from './openBriefingSession'
import { ANALYSIS_STATUS_KEY, ANALYSIS_STATUS_TONE } from './analysisStatusPresentation'
import { MiSideDrawer } from './MiSideDrawer'
import type { AnalysisRegenerateResult } from './marketAnalysisRequestRunner'
import { SEND_ACTION_READY } from '../../shared/ipc/analysisConclusionSendClient'
import { AnalysisConclusionSendButton } from './AnalysisConclusionSendButton'
import { AnalysisConclusionSendStatus } from './AnalysisConclusionSendStatus'
import { ANALYSIS_SEND_CHANNELS_LABEL_KEY, analysisConclusionSendText, resolveAnalysisSendText } from './analysisConclusionSendText'
import { useAnalysisConclusionSend } from './useAnalysisConclusionSend'
import { sendActionOffered, useAnalysisConclusionSendReadiness } from './useAnalysisConclusionSendReadiness'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { Info } from 'lucide-react'
import { IconButton } from '@platform/ui/components/icon-button'
import { Popover } from '@platform/ui/components/popover'
import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

export type AnalysisDetailDrawerText = Readonly<{ closeDetail: string; detailUnavailable: string }>

/**
 * 「重新生成」的结果句。
 *
 * 拒绝的那几档**不另造说法**：同一个原因在时间轴与抽屉里说同一句话（取同两个键），只有这一屏才
 * 需要的两句（正在重跑、已出新的一条）是新的。
 */
export type AnalysisRegenerateText = Readonly<{
  regenerateConclusionRunning: string
  regenerateConclusionPublished: string
  analysisRefreshAlreadyAvailable: string
  analysisRefreshFailed: string
  analysisStillRunning: string
  analysisServiceNotReady: string
  analysisProviderNotReady: string
  analysisInsufficientEvidence: string
}>

type Props = Readonly<{
  text: AnalysisDetailText & AnalysisRegenerateText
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
 * 一次重跑请求的结果 → 读者看到的那一句话。
 *
 * 每一档都有句子，且分得出「要你去改点什么」和「只是还没轮到」：成功、拒绝、仍在跑不许说成同一句。
 * `undefined`（没点过）与 `running`（刚点下）都在这里，调用方不必再拼文案。
 */
export function regenerateNoticeOf(result: AnalysisRegenerateResult | 'running' | undefined,
  text: AnalysisRegenerateText): AnalysisRegenerateNotice | undefined {
  if (result === undefined) return undefined
  if (result === 'running') return { tone: 'info', message: text.regenerateConclusionRunning }
  if (result.state === 'published') return { tone: 'info', message: text.regenerateConclusionPublished }
  if (result.state === 'pending') return { tone: 'info', message: text.analysisStillRunning }
  if (result.state === 'failed' || result.state === 'unreadable') return { tone: 'error', message: text.analysisRefreshFailed }
  switch (result.reason) {
    case 'already-available': return { tone: 'info', message: text.analysisRefreshAlreadyAvailable }
    case 'not-ready': return { tone: 'info', message: text.analysisServiceNotReady }
    case 'provider-not-ready': return { tone: 'error', message: text.analysisProviderNotReady }
    case 'insufficient-evidence': return { tone: 'error', message: text.analysisInsufficientEvidence }
    // `unavailable` 是「当前没有符合条件的内容」：对重跑来说这也是「没跑成」，照失败说，
    // 但不假装是网络问题——句子只说这一句，原因码在运行日志里。
    default: return { tone: 'error', message: text.analysisRefreshFailed }
  }
}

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
 *
 * **「重新生成」要有反馈**（用户 2026-11-29）：点下去立刻进加载态，结束给出「已出新的一条」或具名
 * 原因。从前是 `void regenerate(...)` 把结果扔掉，于是点击与服务端的拒绝都只有控制台知道。
 */
export function AnalysisDetailDrawer({ text, workspaceText, timeline, openEntry, returnFocusTo, escYields = false, onOpenChange }: Props): React.ReactElement | null {
  const formatTime = useShellTimeFormat()
  const resolveProductText = useProductTextKey()
  const openEntryId = openEntry?.id
  // The drawer may be opened from the conclusion card as well as from the
  // timeline, so it primes its own detail read.
  useEffect(() => { if (openEntry) timeline.ensureDetail(openEntry) }, [openEntryId])
  const language = useShellLanguage()
  const sendText = analysisConclusionSendText(language)
  /**
   * 「发送到频道」跟着**这一条**走（用户 2026-11-30：从时间轴那片挪进详情抽屉）。
   *
   * 目标就是当前打开的这条记录自己的运行；0 条通道不摆按钮、回执类型没就绪也不摆（藏在
   * `SEND_ACTION_READY` 后面），抽屉照常可用——空的发送入口比没有更糟。
   */
  const sendTargetRunId = openEntry?.analysisRunId ?? undefined
  const sendReadiness = useAnalysisConclusionSendReadiness({ open: sendTargetRunId !== undefined })
  const canSend = SEND_ACTION_READY && sendTargetRunId !== undefined && sendActionOffered(sendReadiness)
  const { phase: sendPhase, send } = useAnalysisConclusionSend({
    text: sendText,
    analysisRunId: sendTargetRunId,
    // 时刻按读者时区格式化（平台那一份），不拿本机时间凑。
    formatNow: () => formatTime(new Date().toISOString(), 'minute')
  })
  // 发送的说明句（只表示通道受理，不等于已送达）跟着按钮一起挪过来：删了就是少一句话。
  const SEND_INFO_KEY = 'pages.intelligence.portal.analysisTimeline.sendInfo'
  const SEND_INFO_LABEL_KEY = 'pages.intelligence.portal.analysisTimeline.sendInfoLabel'
  const [regenerateState, setRegenerateState] = useState<AnalysisRegenerateResult | 'running' | undefined>()
  // 换一条记录就清掉上一次的结果：留着就是「这一条刚才失败了」的假话。
  useEffect(() => { setRegenerateState(undefined) }, [openEntryId])

  if (!openEntry) return null
  const detail = timeline.details[openEntry.id]
  const pending = timeline.detailState[openEntry.id]
  const regenerating = regenerateState === 'running'
  const regenerateNotice = regenerateNoticeOf(regenerateState, text)
  const regenerate = (): void => {
    if (regenerating) return
    setRegenerateState('running')
    void timeline.regenerateConclusion(openEntry.eventGroupId).then(
      result => setRegenerateState(result),
      // 请求本身抛了（还没走到服务端的回答）：也要落在屏幕上，不能让按钮一直转。
      () => setRegenerateState({ state: 'failed' })
    )
  }
  return <MiSideDrawer actions={canSend ? <>
      {/* 说明句走 `content`（ⓘ 那一档），不进正文：它只解释「受理 ≠ 已送达」。 */}
      <Popover
        content={sendText.infoHint}
        trigger={(triggerProps) => <IconButton
          {...triggerProps}
          ariaLabelKey={SEND_INFO_LABEL_KEY}
          icon={Info}
          resolveText={resolveProductText}
          size="sm"
          variant="plain"
        />}
      />
      <AnalysisConclusionSendButton
        onSelect={() => void send()}
        sending={sendPhase.kind === 'sending'}
        text={sendText}
      />
    </> : undefined}
    title={text.detail} closeLabel={workspaceText.closeDetail} onClose={() => onOpenChange(undefined)}
    returnFocusTo={returnFocusTo}
    escYields={escYields}
    meta={<><time>{formatTime(openEntry.occurredAt, 'second')}</time><StatusPill labelKey={ANALYSIS_STATUS_KEY[openEntry.status]} resolveText={resolveProductText} tone={ANALYSIS_STATUS_TONE[openEntry.status]} /></>}>
    {/* 发送结果只在标题下方这一行说：不弹 toast，也不拿按钮的状态冒充回执。 */}
    {sendPhase.kind === 'result' ? <AnalysisConclusionSendStatus
      ariaLabelKey={ANALYSIS_SEND_CHANNELS_LABEL_KEY}
      resolveText={(key) => resolveAnalysisSendText(sendText, key)}
      status={sendPhase.status} /> : null}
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
    {/* 成功行也给「打开会话」（用户 2026-11-30）：读者要回看这次问了什么、答了什么，入口不该只在失败行上。 */}
    {detail && detail.summary ? <AnalysisRunSessionEntry
      loadSession={() => readAnalysisRunSession(detail.run.id)}
      onOpenSession={(sessionId) => { void openBriefingSessionWithShell(sessionId) }}
      runId={detail.run.id}
      text={text.failure.sessionEntry} /> : null}
    {detail && detail.summary ? <AnalysisConclusionDetail
      detail={detail}
      // 手动重跑永远走市场线（2026-11-20 去掉了按组类别藏按钮）：这一屏点下去产出的就是市场分析。
      onRegenerate={regenerate}
      regenerating={regenerating}
      {...(regenerateNotice === undefined ? {} : { regenerateNotice })}
      text={text} /> : null}
    {/* 失败行没有摘要：换成失败视图——具名原因、打开会话、模型原始输出（默认收起）。 */}
    {detail && !detail.summary ? <AnalysisFailurePanel
      loadRawOutput={() => readAnalysisRunRawOutput(detail.run.id)}
      loadSession={() => readAnalysisRunSession(detail.run.id)}
      onOpenSession={(sessionId) => { void openBriefingSessionWithShell(sessionId) }}
      run={detail.run}
      text={text.failure} /> : null}
  </MiSideDrawer>
}
