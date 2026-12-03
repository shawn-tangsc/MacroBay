import { useCallback, useState } from 'react'
import { Select } from 'antd'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'
import { STATE_VIEW_ACTION_KEYS } from '@platform/ui/components/state/stateViewText'

import { useAgentText } from '../../agentTextProvider'
import { resolveAgentTextKey } from '../../agentTooltipText'
import AgentProcessDetail from './AgentProcessDetail'
import AgentProcessIndex, { type AgentProcessFoldView } from './AgentProcessIndex'
import AgentProcessNotice from './AgentProcessNotice'
import { listSessionEventsByRangeViaApi } from './agentProcessDataApi'
import { buildAgentProcessRows } from './agentProcessViewModel'
import { useAgentSessionProcess, type AgentProcessLoadState } from './useAgentSessionProcess'
import type { AgentProcessApprovalState, AgentProcessTimelineItem } from './agentProcessTimeline'

import './agentProcess.css'

type AgentProcessPanelProps = {
  sessionId: string
  /** 会话创建时刻：判「早于过程记录上线」用。缺了就不判这一档。 */
  sessionCreatedAt?: string | null
}

/**
 * 「过程」正文：左索引 + 右详情。
 *
 * 数据只走三条只读通道，渲染层没有写事件的路，也没有跨会话读的路。
 *
 * 六种「没有」分开画，两两之间读者必须看得出区别：
 * ```
 * empty  早于过程记录上线 / 从没记过 / 这一段没有事件
 * error  账本没建好 / 库比本版新 / 版本读不出 / 其它读失败
 * ```
 * 首帧只画「正在读」：先画空态再翻成时间线，等于先报一个还没查清的事实。
 */
export default function AgentProcessPanel({
  sessionId,
  sessionCreatedAt = null
}: AgentProcessPanelProps): React.ReactElement {
  const t = useAgentText()
  const processText = t.processFlow
  const resolveText = (key: string): string => resolveAgentTextKey(t, key)
  const { state, reload, selectEpoch } = useAgentSessionProcess({
    sessionId,
    sessionCreatedAt,
    open: true
  })
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null)
  const [expandedFolds, setExpandedFolds] = useState<ReadonlySet<string>>(() => new Set())
  const [folds, setFolds] = useState<Readonly<Record<string, AgentProcessFoldView>>>({})

  const toggleFold = useCallback((key: string, fromSeq: number, toSeq: number): void => {
    setExpandedFolds((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
        return next
      }
      next.add(key)
      return next
    })
    setFolds((current) => {
      if (current[key] !== undefined) return current
      return {
        ...current,
        [key]: { count: toSeq - fromSeq + 1, status: 'loading', rows: [] }
      }
    })
    const epoch = key.slice(0, key.indexOf(':'))
    if (epoch === '') return
    void listSessionEventsByRangeViaApi(window.platform, sessionId, epoch, fromSeq, toSeq).then((result) => {
      setFolds((current) => {
        if (current[key] === undefined) return current
        if (!result.ok) return { ...current, [key]: { ...current[key]!, status: 'failed' } }
        return {
          ...current,
          [key]: { count: result.events.length, status: 'ready', rows: buildAgentProcessRows(result.events) }
        }
      })
    })
  }, [sessionId])

  return renderState({
    state,
    resolveText,
    processText,
    selectedSeq,
    onSelect: setSelectedSeq,
    onRetry: reload,
    onSelectEpoch: selectEpoch,
    folds,
    expandedFolds,
    onToggleFold: toggleFold
  })
}

function renderState(input: {
  state: AgentProcessLoadState
  resolveText: (key: string) => string
  processText: ReturnType<typeof useAgentText>['processFlow']
  selectedSeq: number | null
  onSelect: (seq: number) => void
  onRetry: () => void
  onSelectEpoch: (epoch: string) => void
  folds: Readonly<Record<string, AgentProcessFoldView>>
  expandedFolds: ReadonlySet<string>
  onToggleFold: (key: string, fromSeq: number, toSeq: number) => void
}): React.ReactElement {
  const { state, processText, resolveText } = input
  if (state.status === 'loading') {
    return <LoadingState label={processText.loading} />
  }
  if (state.status === 'before-ledger') {
    // 组件表达不了（见 AgentProcessNotice）：empty 闭集里没有「早于记录上线」这一码。
    return <AgentProcessNotice sentence={processText.beforeLedger} />
  }
  if (state.status === 'never-recorded') {
    return <StateView state="empty" reasonCode="not-yet" size="sm" />
  }
  if (state.status === 'segment-empty') {
    return <StateView state="empty" reasonCode="nothing-in-window" size="sm" />
  }
  if (state.status === 'unavailable') {
    if (state.reason === 'ledger-schema-future') {
      // 重试不会让它变好（要升级应用），所以这里**不给重试**——给了就是假按钮。
      return <AgentProcessNotice sentence={processText.unavailable.ledgerFuture} />
    }
    const sentenceKey =
      state.reason === 'ledger-unavailable'
        ? 'ledgerUnavailable'
        : state.reason === 'ledger-version-unreadable'
          ? 'ledgerVersionUnreadable'
          : state.reason === 'session-not-found'
            ? 'sessionNotFound'
            : state.reason === 'invalid-input'
              ? 'invalidInput'
              : 'readFailed'
    return (
      <StateView
        state="error"
        reasonCode="unreadable"
        size="sm"
        details={{ bodyText: processText.unavailable[sentenceKey] }}
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: input.onRetry }}
      />
    )
  }

  // 一张 seq → 行 的表：时间线上的行 **加上**已展开的折起行。
  // 只查 items 的话，点展开后的行左边会高亮、右边不动——那是假控件。
  const rowIndex = new Map<number, {
    row: Extract<AgentProcessTimelineItem, { type: 'row' }>['row']
    approval: AgentProcessApprovalState | null
    callWithoutResult: boolean
  }>()
  for (const item of state.items) {
    if (item.type === 'row') {
      rowIndex.set(item.row.seq, {
        row: item.row,
        approval: item.approval,
        callWithoutResult: item.callWithoutResult
      })
    }
  }
  for (const fold of Object.values(input.folds)) {
    if (fold.status !== 'ready') continue
    for (const foldedRow of fold.rows) {
      if (rowIndex.has(foldedRow.seq)) continue
      // 折起段里只有工具行（折叠规则排除了「有调用无结果」），所以审批与缺失两格恒为空。
      rowIndex.set(foldedRow.seq, { row: foldedRow, approval: null, callWithoutResult: false })
    }
  }
  const selected = input.selectedSeq === null ? undefined : rowIndex.get(input.selectedSeq)
  const row = selected?.row ?? null
  const approval = selected?.approval ?? null
  const callWithoutResult = selected?.callWithoutResult ?? false
  return (
    <div className="agent-process">
      <div>
        {state.epochs.length > 1 ? (
          <div className="agent-process__epoch">
            <span>{processText.epochSelectLabel}</span>
            <Select
              size="small"
              value={state.epoch}
              aria-label={processText.epochSelectLabel}
              onChange={(value: string) => input.onSelectEpoch(value)}
              options={state.epochs.map((item, index) => ({
                value: item.runtimeEpoch,
                label: processText.epochCount(index + 1, state.epochs.length)
              }))}
            />
          </div>
        ) : null}
        <AgentProcessIndex
          items={state.items}
          selectedSeq={input.selectedSeq}
          onSelect={input.onSelect}
          resolveText={resolveText}
          label={processText.title}
          countLabel={processText.stepCount(
            // 步数 = 时间线上真的列出来的行 + 折起段里被收起来的行数。
            // 只数 row 的话，20 条工具行折成一条后头部会写「0 步」，同一屏下面却写「已折起 · 20 步」。
            state.items.reduce(
              (total, item) =>
                item.type === 'row' ? total + 1 : item.type === 'folded' ? total + item.count : total,
              0
            )
          )}
          folds={input.folds}
          expandedFolds={input.expandedFolds}
          onToggleFold={input.onToggleFold}
          text={{
            unknownSummary: processText.unknownSummary,
            folded: processText.folded,
            expand: processText.expand,
            collapse: processText.collapse,
            expandFailed: processText.expandFailed,
            callWithoutResult: processText.callWithoutResult,
            epochBreak: processText.epochBreak,
            loading: processText.loading
          }}
        />
      </div>
      <AgentProcessDetail
        row={row}
        approval={approval}
        callWithoutResult={callWithoutResult}
        resolveText={resolveText}
        labels={{
          what: processText.detail.what,
          got: processText.detail.got,
          state: processText.detail.state,
          prompt: processText.detailPrompt
        }}
        approvalText={{
          waiting: processText.approval.waiting,
          approved: processText.approval.approved,
          denied: processText.approval.denied,
          timedOut: processText.approval.timedOut,
          who: processText.approval.who,
          byReader: processText.approval.byReader,
          byChannel: processText.approval.byChannel,
          bySessionStop: processText.approval.bySessionStop,
          byRuntimeDispose: processText.approval.byRuntimeDispose,
          waited: processText.approval.waited,
          waitedMs: processText.approval.waitedMs,
          waitedSeconds: processText.approval.waitedSeconds,
          waitedMinutes: processText.approval.waitedMinutes,
          separator: processText.fields.separator
        }}
        callWithoutResultText={processText.callWithoutResult}
      />
    </div>
  )
}
